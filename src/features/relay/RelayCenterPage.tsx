/**
 * RelayCenterPage —— **视图层**（09-22：状态与逻辑已提成 useRelayCenterPageState，本文件只剩 JSX）。
 * ⛔ 解构名与 hook 返回键同名 ⇒ JSX 与搬迁前逐字一致。
 */
import { AlertTriangle, ArrowUpRight, Bot, Check, ChevronDown, Clock3, Copy, Eye, EyeOff, FolderTree, Plus, Play, RefreshCw, Settings2, Sparkles, Trash2, X, Zap, CircleCheck, ChevronRight, Wallet, LogIn } from "lucide-react";
export { RelayBalanceBadge, RelayAccountEntryBanner } from "./RelayCenterPage/01-balance-badge";
import { useRelayCenterPageState } from "./RelayCenterPage/use-relay-center-page-state";
import { RelayCenterPageSubscriptionBanner } from "./RelayCenterPage/01-subscription-banner";
import { RelayCenterPageAccountGrid } from "./RelayCenterPage/02-account-grid";
import { RelayCenterPageManageModal } from "./RelayCenterPage/03-manage-modal";
import { RelayCenterPageLoginModal } from "./RelayCenterPage/04-login-modal";
import { RelayCenterPagePlansModal } from "./RelayCenterPage/05-plans-modal";
import { RelayErrorDialog } from "./RelayCenterPage/06-error-dialog";

/** 中转中心页：订阅横幅 + 账号网格 + 管理/登录/套餐三个弹窗。 */
export function RelayCenterPage({ busy, activeProvider, onActivate, onNotice, onOpenModelSettings, openAppConfirm }: { busy: boolean; activeProvider?: string; onActivate: (mode: "balance" | "plan", group?: { group_id: number; group_name: string }, explicitKey?: { id: any; name: any; key: string; group_id: number | null }) => Promise<void> | void; onNotice: (m: string) => void; onOpenModelSettings: () => void; openAppConfirm: (title: string, text: string, confirmLabel?: string) => Promise<boolean> }) {
  const { account, setAccount, draft, setDraft, overview, setOverview, err, setErr, working, setWorking, active, isActiveProvider, refreshing, setRefreshing, load, accounts, setAccounts, manageOpen, setManageOpen, loginModalOpen, setLoginModalOpen, browserLogin, reloadAccounts, isLiveRow, autoConfigure, login, switchAccount, removeAccount, toggleAccount, openManage, switchTarget, subs, progress, showKeyForm, setShowKeyForm, newKey, setNewKey, creatingKey, setCreatingKey, keyGroups, setKeyGroups, collapsedGroups, setCollapsedGroups, keysCollapsed, setKeysCollapsed, loadKeyGroups, authTab, setAuthTab, regDraft, setRegDraft, plansOpen, setPlansOpen, plans, setPlans, plansLoading, setPlansLoading, plansErr, setPlansErr, watching, setWatching, watchRef, subChangeKey, stopWatch, verifyPayment, startWatch, openPurchase, openPlans, register, groupNameOf, createKey, useKeyFromGroup, keyManage, setKeyManage, changeKeyGroup, deleteKey, keyVisible, setKeyVisible, currentKey, maskKey } = useRelayCenterPageState({ busy, activeProvider, onActivate, onNotice, onOpenModelSettings, openAppConfirm });
  return (
    <section className="settings-section stack relay-center">
      <RelayCenterPageSubscriptionBanner account={account} accounts={accounts} busy={busy} load={load} onNotice={onNotice} openManage={openManage} openPlans={openPlans} overview={overview} progress={progress} refreshing={refreshing} setAuthTab={setAuthTab} setLoginModalOpen={setLoginModalOpen} stopWatch={stopWatch} subs={subs} switchTarget={switchTarget} verifyPayment={verifyPayment} watching={watching} working={working} />
      {/* ⛔ 12-14 用户：「报错为啥总是固定在这里展示，不能弹窗吗」⇒ 页面级错误改成弹窗
          （不占页面布局、不跟下一轮操作抢位置；点「知道了」/ 遮罩才关，⛔ 不自动消失）。
          原来这里是一条常驻的 .relay-account-err 红字条。 */}
      {err && <RelayErrorDialog message={err} onClose={() => setErr("")} onNotice={onNotice} />}
      <RelayCenterPageAccountGrid accounts={accounts} activeProvider={activeProvider} isActiveProvider={isActiveProvider} keyGroups={keyGroups} openManage={openManage} removeAccount={removeAccount} setLoginModalOpen={setLoginModalOpen} switchAccount={switchAccount} toggleAccount={toggleAccount} working={working} />
      <RelayCenterPageManageModal account={account} accounts={accounts} active={active} busy={busy} changeKeyGroup={changeKeyGroup} createKey={createKey} creatingKey={creatingKey} deleteKey={deleteKey} keyManage={keyManage} currentKey={currentKey} groupNameOf={groupNameOf} isActiveProvider={isActiveProvider} isLiveRow={isLiveRow} keyGroups={keyGroups} keyVisible={keyVisible} keysCollapsed={keysCollapsed} load={load} manageOpen={manageOpen} maskKey={maskKey} newKey={newKey} onNotice={onNotice} onOpenModelSettings={onOpenModelSettings} overview={overview} progress={progress} refreshing={refreshing} removeAccount={removeAccount} setKeyVisible={setKeyVisible} setKeysCollapsed={setKeysCollapsed} setManageOpen={setManageOpen} setKeyManage={setKeyManage} setNewKey={setNewKey} setShowKeyForm={setShowKeyForm} showKeyForm={showKeyForm} subs={subs} switchTarget={switchTarget} useKeyFromGroup={useKeyFromGroup} working={working} />
      <RelayCenterPageLoginModal authTab={authTab} browserLogin={browserLogin} draft={draft} login={login} loginModalOpen={loginModalOpen} regDraft={regDraft} register={register} setAuthTab={setAuthTab} setDraft={setDraft} setErr={setErr} setLoginModalOpen={setLoginModalOpen} setRegDraft={setRegDraft} working={working} />
      <RelayCenterPagePlansModal account={account} openPurchase={openPurchase} overview={overview} plans={plans} plansErr={plansErr} plansLoading={plansLoading} plansOpen={plansOpen} setPlansOpen={setPlansOpen} subs={subs} working={working} />
    </section>
  );
}
