//! reqwest クライアントの TLS 設定（暗号プロバイダと証明書検証）の共通処理。
//!
//! - 暗号プロバイダ: reqwest を `rustls-no-provider` で使うため、クライアント構築前に
//!   aws-lc-rs プロバイダを install する（未設定だと `ClientBuilder::build()` が panic する）。
//!   aws-lc-rs を使う理由は、ring が耐量子の鍵交換に対応せず、rustls のプロバイダとして非推奨のため。
//!   desktop は updater 経由で ring も依存に残るが、起動直後の install により aws-lc-rs が使われる。
//!   Tauri 自身が作るクライアント（mobile の開発プロキシ）は [`configure_tls`] を通らないため、
//!   `lib.rs` の `run()` の先頭でも install する。
//! - 証明書検証: desktop は reqwest 既定の OS 検証器（rustls-platform-verifier）。
//!   Android は platform-verifier の JNI 初期化を避けるため、同梱ルート証明書
//!   （webpki-root-certs）だけを信頼する。

/// aws-lc-rs の暗号プロバイダをプロセス既定として install する（2 回目以降は何もしない）。
pub(crate) fn ensure_crypto_provider() {
    // 既に install 済み（updater など他の経路が先に install した場合を含む）なら Err が返るだけなので無視する。
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

/// 全 reqwest クライアント共通の TLS 設定を適用する。
pub(crate) fn configure_tls(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    ensure_crypto_provider();
    #[cfg(target_os = "android")]
    {
        with_bundled_roots_only(builder)
    }
    #[cfg(not(target_os = "android"))]
    {
        builder
    }
}

/// 同梱ルート証明書だけを信頼する設定にする（Android で使用。テストのため cfg なし）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn with_bundled_roots_only(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    builder.tls_certs_only(bundled_root_certs())
}

/// webpki-root-certs の同梱ルート証明書を reqwest の証明書に変換する。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn bundled_root_certs() -> Vec<reqwest::Certificate> {
    webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|der| reqwest::Certificate::from_der(der.as_ref()).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair};
    use rustls::crypto::CryptoProvider;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
    use rustls::{NamedGroup, ServerConfig};
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::task::JoinHandle;
    use tokio_rustls::TlsAcceptor;

    const TEST_TIMEOUT: Duration = Duration::from_secs(10);

    /// テスト時に生成する認証局と、その認証局が署名した 127.0.0.1 向けサーバー証明書。
    struct TestPki {
        ca: CertificateDer<'static>,
        server_cert: CertificateDer<'static>,
        server_key: Vec<u8>,
    }

    fn create_test_pki() -> TestPki {
        let ca_key = KeyPair::generate().unwrap();
        let mut ca_params = CertificateParams::new(Vec::<String>::new()).unwrap();
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let ca = ca_params.self_signed(&ca_key).unwrap();
        let issuer = Issuer::new(ca_params, ca_key);

        let server_key = KeyPair::generate().unwrap();
        let server_cert = CertificateParams::new(vec!["127.0.0.1".to_string()])
            .unwrap()
            .signed_by(&server_key, &issuer)
            .unwrap();

        TestPki {
            ca: ca.der().clone(),
            server_cert: server_cert.der().clone(),
            server_key: server_key.serialize_der(),
        }
    }

    /// 接続を 1 件だけ受けて最小の 200 応答を返すローカル TLS サーバーを起動する。
    /// タスクの結果は、ハンドシェイクで選ばれた鍵交換グループ。
    async fn spawn_tls_server(
        pki: &TestPki,
        provider: Arc<CryptoProvider>,
    ) -> (String, JoinHandle<std::io::Result<NamedGroup>>) {
        let config = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![pki.server_cert.clone()],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(pki.server_key.clone())),
            )
            .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(config));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("https://{}/", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            tokio::time::timeout(TEST_TIMEOUT, serve_once(listener, acceptor)).await?
        });
        (url, server)
    }

    async fn serve_once(
        listener: TcpListener,
        acceptor: TlsAcceptor,
    ) -> std::io::Result<NamedGroup> {
        let (tcp, _) = listener.accept().await?;
        let mut stream = acceptor.accept(tcp).await?;
        let group = stream
            .get_ref()
            .1
            .negotiated_key_exchange_group()
            .ok_or_else(|| std::io::Error::other("鍵交換グループが取得できない"))?
            .name();

        let mut request = Vec::new();
        let mut buffer = [0u8; 1024];
        while !request.windows(4).any(|window| window == b"\r\n\r\n") {
            let read = stream.read(&mut buffer).await?;
            if read == 0 {
                break;
            }
            request.extend_from_slice(&buffer[..read]);
        }
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await?;
        stream.shutdown().await?;
        Ok(group)
    }

    /// アプリ共通の TLS 設定に、テスト用の認証局だけを信頼させたクライアントで GET する。
    async fn get_trusting(
        url: &str,
        ca: &CertificateDer<'static>,
    ) -> reqwest::Result<reqwest::Response> {
        let ca = reqwest::Certificate::from_der(ca.as_ref()).unwrap();
        configure_tls(reqwest::Client::builder())
            .tls_certs_only([ca])
            .no_proxy()
            .timeout(TEST_TIMEOUT)
            .build()
            .unwrap()
            .get(url)
            .send()
            .await
    }

    fn default_provider() -> Arc<CryptoProvider> {
        ensure_crypto_provider();
        CryptoProvider::get_default()
            .expect("既定の暗号プロバイダが無い")
            .clone()
    }

    /// 耐量子の鍵交換に対応しないサーバーを模した、x25519 だけのプロバイダ。
    fn x25519_only_provider() -> Arc<CryptoProvider> {
        let mut provider = rustls::crypto::aws_lc_rs::default_provider();
        provider.kx_groups = vec![rustls::crypto::aws_lc_rs::kx_group::X25519];
        Arc::new(provider)
    }

    #[test]
    fn 既定の暗号プロバイダは耐量子の鍵交換を最優先する() {
        let provider = default_provider();
        assert_eq!(provider.kx_groups[0].name(), NamedGroup::X25519MLKEM768);
    }

    #[tokio::test]
    async fn 通信クライアントは耐量子の鍵交換でtlsサーバーに接続する() {
        let pki = create_test_pki();
        let (url, server) = spawn_tls_server(&pki, default_provider()).await;

        let response = get_trusting(&url, &pki.ca).await.unwrap();

        assert_eq!(response.status(), reqwest::StatusCode::OK);
        assert_eq!(server.await.unwrap().unwrap(), NamedGroup::X25519MLKEM768);
    }

    #[tokio::test]
    async fn 耐量子の鍵交換に非対応のサーバーにはx25519で接続できる() {
        let pki = create_test_pki();
        let (url, server) = spawn_tls_server(&pki, x25519_only_provider()).await;

        let response = get_trusting(&url, &pki.ca).await.unwrap();

        assert_eq!(response.status(), reqwest::StatusCode::OK);
        assert_eq!(server.await.unwrap().unwrap(), NamedGroup::X25519);
    }

    #[tokio::test]
    async fn 信頼していない認証局の証明書を持つサーバーへの接続は失敗する() {
        let pki = create_test_pki();
        let untrusted = create_test_pki();
        let (url, server) = spawn_tls_server(&pki, default_provider()).await;

        let error = get_trusting(&url, &untrusted.ca).await.unwrap_err();

        assert!(error.is_connect(), "接続の失敗ではない: {error:?}");
        assert!(server.await.unwrap().is_err());
    }

    #[test]
    fn 同梱ルート証明書だけで検証する設定の通信クライアントを作成できる() {
        ensure_crypto_provider();
        let client = with_bundled_roots_only(reqwest::Client::builder()).build();
        assert!(client.is_ok());
    }

    /// `lib.rs` の `pub fn run()` 本体（`//` 行を除く）を返す。
    fn run_body() -> String {
        let src = include_str!("lib.rs");
        let start = src.find("pub fn run()").expect("run() が見つからない");
        let rest = &src[start..];
        let end = rest.find("\n}").expect("run() の終端が見つからない");
        rest[..end]
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn 起動処理はtauriの初期化より前に全ターゲットで暗号プロバイダを設定する() {
        let body = run_body();
        let install = body
            .find("http_tls::ensure_crypto_provider();")
            .expect("run() に暗号プロバイダの設定の呼び出しが無い");
        let builder = body
            .find("tauri::Builder::default()")
            .expect("run() に Tauri の初期化が見つからない");

        assert!(
            install < builder,
            "暗号プロバイダの設定が Tauri の初期化より後にある"
        );
        let previous_line = body[..install].trim_end().lines().last().unwrap_or("");
        assert!(
            !previous_line.trim_start().starts_with("#[cfg"),
            "暗号プロバイダの設定が条件コンパイルで限定されている"
        );
    }

    #[test]
    fn 同梱ルート証明書が1件以上含まれる() {
        let certs = bundled_root_certs();
        assert!(!certs.is_empty());
        assert_eq!(certs.len(), webpki_root_certs::TLS_SERVER_ROOT_CERTS.len());
    }
}
