/** 幅か高さが 0 か（Windows では最小化でウィンドウの中身の大きさが 0 になる） */
export function isCollapsed(element: HTMLElement): boolean {
  return element.clientWidth === 0 || element.clientHeight === 0;
}
