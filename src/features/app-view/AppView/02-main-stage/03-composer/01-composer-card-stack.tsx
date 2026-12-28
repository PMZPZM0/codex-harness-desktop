/**
 * ComposerComposerCardStack —— 主舞台的全局通知栈挂载点（09-22 从 03-composer.tsx 分出，纯搬迁）。
 * 12-28：渲染实现抽到 shared/NoticeStack（主界面 + 工作伙伴独立窗共用同一份，⛔ 别再各写一份）。
 */
import type { HarnessAppApi } from "../../../../app-state/useHarnessApp";
import { NoticeStack } from "../../../../shared/NoticeStack";

/** 输入区上方的通知栈（逐条独立倒计时、可关闭）。 */
export function ComposerComposerCardStack({ app }: { app: HarnessAppApi }) {
  return (
    <NoticeStack
      notices={app.notices}
      dismissNotice={app.dismissNotice}
      openThread={app.openThread}
      runEnvironmentCheck={app.runEnvironmentCheck}
    />
  );
}
