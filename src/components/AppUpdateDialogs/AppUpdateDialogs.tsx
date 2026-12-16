// src/components/AppUpdateDialogs/AppUpdateDialogs.tsx
// App 直下で出す起動時系ダイアログ（アプリ更新 / 更新内容 / H.264 セットアップ）をまとめる。
// App の分岐数（複雑度）を抑えるために切り出した、状態を持たない表示専用コンポーネント。
import React from "react";
import type { useAppUpdater } from "@/hooks/useAppUpdater";
import type { useH264Setup } from "@/hooks/useH264Setup";
import type { useWhatsNew } from "@/hooks/useWhatsNew";
import { H264SetupDialog } from "../H264SetupDialog/H264SetupDialog";
import { UpdateDialog } from "../UpdateDialog/UpdateDialog";
import { WhatsNewDialog } from "../WhatsNewDialog/WhatsNewDialog";

interface Props {
  updater: ReturnType<typeof useAppUpdater>;
  whatsNew: ReturnType<typeof useWhatsNew>;
  h264Setup: ReturnType<typeof useH264Setup>;
  onOpenReleasePage: () => void;
}

export const AppUpdateDialogs: React.FC<Props> = ({
  updater,
  whatsNew,
  h264Setup,
  onOpenReleasePage,
}) => (
  <>
    {updater.available && (
      <UpdateDialog
        update={updater.available}
        installing={updater.installing}
        progress={updater.progress}
        installError={updater.installError}
        onInstall={updater.install}
        onLater={updater.dismiss}
        onSnooze={updater.snooze}
        onSkip={updater.skip}
      />
    )}

    {whatsNew.selection && (
      <WhatsNewDialog
        entries={whatsNew.selection.entries}
        hasMore={whatsNew.selection.hasMore}
        onOpenReleasePage={onOpenReleasePage}
        onClose={whatsNew.dismiss}
      />
    )}

    {h264Setup.isDialogOpen && (
      <H264SetupDialog
        downloadState={h264Setup.downloadState}
        downloadError={h264Setup.downloadError}
        relaunchError={h264Setup.relaunchError}
        onDownload={h264Setup.download}
        onDismiss={h264Setup.dismiss}
        onClose={h264Setup.close}
        onRelaunch={h264Setup.relaunchApp}
      />
    )}
  </>
);
