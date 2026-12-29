/* 团队协作门户（本地先行版）：零依赖原生 JS 单页 */
const app = document.getElementById("app");

const state = {
  me: null,
  view: "projects",
  projects: [],
  scopes: [],
  templates: [],
  teamUsers: [],
  projectId: "",
  issuedKey: null,
  inboxFilter: "all",
  inboxStatus: "all",
  inboxCategory: "all",
  data: {},
  toastTimer: 0,
};

/* 与 server.mjs 对齐的前端预检（服务端仍会强制校验）。 */
const MAX_BASE_FILE_BYTES = 16 * 1024 * 1024;
const MAX_SUB_FILE_BYTES = 8 * 1024 * 1024;
/* 12-30 邮件分类（与桌面端 mailbox-spec.mjs / server.mjs 同名同义）。 */
const INBOX_CATEGORY_OPTIONS = [["chat", "[对话] 对话"], ["task", "[任务] 任务"], ["result", "[回执] 回执"], ["question", "[提问] 提问"], ["notice", "[通知] 通知"], ["project", "[项目] 项目"], ["approval", "[审批] 审批"], ["system", "[系统] 系统"]];
const inboxCategoryLabel = (id) => (INBOX_CATEGORY_OPTIONS.find(([key]) => key === id) || INBOX_CATEGORY_OPTIONS[0])[1];

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTime = (ms) => { try { return new Date(ms).toLocaleString(); } catch { return "—"; } };
const fmtSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`);

async function api(path, options = {}) {
  const headers = { "x-tc-requested-with": "team-collab" };
  let body;
  if (options.body !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(options.body); }
  const res = await fetch(path, { method: options.method || (body !== undefined ? "POST" : "GET"), headers, body, credentials: "same-origin" });
  let data = {};
  try { data = await res.json(); } catch { data = { ok: false, error: `HTTP ${res.status}` }; }
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `请求失败（HTTP ${res.status}）`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(message, error = false) {
  let el = document.getElementById("tc-toast");
  if (!el) { el = document.createElement("div"); el.id = "tc-toast"; document.body.appendChild(el); }
  el.className = `toast${error ? " is-error" : ""}`;
  el.textContent = message;
  el.classList.add("is-show");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => el.classList.remove("is-show"), error ? 4500 : 2600);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

/* ── 登录 / 初始化门禁 ── */

function renderGate(mode) {
  const isSetup = mode === "setup";
  app.innerHTML = `
    <div class="gate">
      <form class="gate-card" id="gate-form">
        <div class="gate-icon">◇</div>
        <h1>${isSetup ? "初始化管理员账户" : "登录团队协作"}</h1>
        <p class="muted">${isSetup ? "首次部署：创建第一个管理员；之后由管理员在「成员」里添加团队账号。" : "管理员与外部团队共用同一入口，按账号角色显示不同功能。"}</p>
        <div class="gate-error" id="gate-error" hidden></div>
        <label class="field"><span>用户名</span><input name="username" autocomplete="username" placeholder="${isSetup ? "例如 admin" : "输入用户名"}" required /></label>
        ${isSetup ? '<label class="field"><span>显示名（可选）</span><input name="displayName" placeholder="例如 张小三" /></label>' : ""}
        <label class="field"><span>密码（至少 6 位）</span><input name="password" type="password" autocomplete="${isSetup ? "new-password" : "current-password"}" placeholder="输入密码" required /></label>
        ${isSetup ? '<label class="field"><span>确认密码</span><input name="confirm" type="password" autocomplete="new-password" placeholder="再输入一次" required /></label>' : ""}
        <button class="btn primary block" type="submit">${isSetup ? "创建管理员并进入" : "登录"}</button>
      </form>
    </div>`;
  document.getElementById("gate-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const username = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");
    const errBox = document.getElementById("gate-error");
    try {
      if (isSetup) {
        if (password.length < 6) throw new Error("密码至少 6 位");
        if (password !== String(form.get("confirm") || "")) throw new Error("两次输入的密码不一致");
        await api("/api/setup", { body: { username, password, displayName: String(form.get("displayName") || "") } });
      } else {
        await api("/api/login", { body: { username, password } });
      }
      await boot();
    } catch (error) {
      errBox.hidden = false;
      errBox.textContent = error.message;
    }
  });
}

/* ── 主界面 ── */

function navItems() {
  const admin = state.me?.role === "admin";
  return admin
    ? [["projects", "项目与基线"], ["review", "提交审核"], ["records", "开发记录"], ["inbox", "AI 收件箱"], ["memory", "项目记忆"], ["keys", "API 接口"], ["users", "成员"], ["audit", "审计"]]
    : [["projects", "项目列表"], ["my", "我的提交"], ["records", "开发记录"], ["inbox", "AI 收件箱"], ["memory", "项目记忆"]];
}

function renderShell() {
  const admin = state.me?.role === "admin";
  app.innerHTML = `
    <header class="topbar">
      <div class="brand"><span class="brand-mark">◇</span><span><b>团队协作</b><small>Codex Harness · 项目主体发放与拓展审核</small></span></div>
      <nav class="nav" id="nav">${navItems().map(([id, label]) => `<button class="nav-btn${state.view === id ? " is-active" : ""}" data-view="${id}">${label}</button>`).join("")}</nav>
      <div class="userbox"><span class="chip">${esc(state.me?.displayName || state.me?.username)}${admin ? " · 管理员" : state.me?.teamName ? ` · ${esc(state.me.teamName)}` : " · 团队"}</span><button class="btn ghost small" id="logout">退出</button></div>
    </header>
    <main class="main" id="main"><div class="loading">加载中…</div></main>`;
  document.getElementById("nav").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-view]");
    if (!btn) return;
    state.view = btn.dataset.view;
    renderShell();
    void loadView();
  });
  document.getElementById("logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST", body: {} }); state.me = null; await boot(); });
}

async function loadProjects() {
  const res = await api("/api/projects");
  state.projects = res.projects || [];
  state.scopes = res.scopes || [];
  state.templates = res.templates || [];
}

async function loadView() {
  const main = document.getElementById("main");
  if (!main) return;
  main.innerHTML = '<div class="loading">加载中…</div>';
  try {
    if (!state.projects.length || ["projects", "records", "memory", "keys", "inbox"].includes(state.view)) await loadProjects();
    if (!state.projectId || !state.projects.some((p) => p.id === state.projectId)) state.projectId = state.projects[0]?.id || "";
    if (state.view === "projects") {
      if (state.me?.role === "admin") {
        try { const ures = await api("/api/admin/users"); state.teamUsers = (ures.users || []).filter((u) => u.role === "team"); } catch { state.teamUsers = []; }
      }
      return renderProjects();
    }
    if (state.view === "review" || state.view === "my") return await renderSubmissions();
    if (state.view === "records") return await renderRecords();
    if (state.view === "inbox") return await renderInbox();
    if (state.view === "memory") return await renderMemory();
    if (state.view === "keys") return await renderKeys();
    if (state.view === "users") return await renderUsers();
    if (state.view === "audit") return await renderAudit();
  } catch (error) {
    if (error.status === 401) { state.me = null; return boot(); }
    main.innerHTML = `<div class="alert">${esc(error.message)}</div>`;
  }
}

function projectSelect(id = "proj-select") {
  return `<select id="${id}" class="input" style="max-width:320px">${state.projects.map((p) => `<option value="${esc(p.id)}"${p.id === state.projectId ? " selected" : ""}>${esc(p.code)} · ${esc(p.name)}</option>`).join("")}</select>`;
}

function bindProjectSelect(rerender) {
  const sel = document.getElementById("proj-select");
  if (sel) sel.addEventListener("change", () => { state.projectId = sel.value; void rerender(); });
}

/* ── 视图：项目与基线 ── */

function renderProjects() {
  const admin = state.me?.role === "admin";
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head">
      <div><h2>项目主体与基线</h2><p class="muted">${admin ? "新建项目 → 上传项目主体基线包（zip，版本号可对应桌面端导出的基线包）→ 生成 API Key 授权给 AI / 团队。" : "下载项目主体基线包，在本地拓展完成后回传提交包给管理员审核。"}</p></div>
      ${admin ? '<button class="btn primary" id="new-project">新建项目</button>' : ""}
    </div>
    <div id="new-project-box"></div>
    <div class="cards" id="project-cards"></div>`;

  const draw = () => {
    const box = document.getElementById("project-cards");
    if (!state.projects.length) {
      box.innerHTML = `<div class="empty">${admin ? "还没有项目。点右上角「新建项目」开始。" : "还没有分配给你的项目。请联系管理员在项目里勾选你的团队账号。"}</div>`;
      return;
    }
    const teamUsers = state.teamUsers || [];
    box.innerHTML = state.projects.map((p) => {
      const latest = p.latestBaseline;
      const assigned = Array.isArray(p.teamUserIds) ? p.teamUserIds : [];
      return `<article class="card project-card" data-id="${esc(p.id)}">
        <div class="card-head">
          <div><b>${esc(p.code)} · ${esc(p.name)}</b><div class="muted small">${esc(p.description || "暂无说明")}</div></div>
          <span class="tag">基线 ${esc(latest?.version || p.baselineVersion || "未上传")}</span>
        </div>
        <div class="kv">
          <span>主体来源：${esc(p.repo || "—")}</span>
          <span>最新基线：${latest ? `${esc(latest.filename)} · ${fmtSize(latest.size)} · ${fmtTime(latest.uploadedAt)}` : "尚未上传"}</span>
          <span>待审核 ${p.submissionCounts.submitted} · 已通过 ${p.submissionCounts.approved} · 退回 ${p.submissionCounts.returned} · 记录 ${p.recordCount} · 记忆 ${p.memoryCount}</span>
        </div>
        ${p.extensions ? `<details class="ext"><summary>扩展点与接口约定（点开）</summary><pre>${esc(p.extensions)}</pre></details>` : ""}
        <div class="row-actions">
          ${latest ? `<a class="btn" href="/api/projects/${encodeURIComponent(p.id)}/baseline/download">下载基线包</a>` : ""}
        </div>
        ${admin ? `
        <form class="inline-form baseline-form" data-id="${esc(p.id)}">
          <b>上传 / 发布新基线</b>
          <div class="form-row">
            <input class="input" name="version" placeholder="版本号，如 v1.0" style="width:130px" />
            <input class="input" name="note" placeholder="基线说明（可选）" />
            <input type="file" name="file" accept=".zip" required />
            <button class="btn primary" type="submit">上传基线</button>
          </div>
        </form>
        <form class="inline-form team-form" data-id="${esc(p.id)}">
          <b>可见团队（勾选可访问该项目的团队账号；未勾选的团队看不到本项目）</b>
          <div class="form-row">
            ${teamUsers.length === 0 ? '<span class="muted small">还没有团队账号，请先到「成员」创建</span>' : teamUsers.map((u) => `<label class="check-inline"><input type="checkbox" value="${esc(u.id)}"${assigned.includes(u.id) ? " checked" : ""}/> ${esc(u.displayName || u.username)}${u.teamName ? `（${esc(u.teamName)}）` : ""}</label>`).join("")}
            <button class="btn small" type="submit">保存</button>
          </div>
        </form>` : `
        <form class="inline-form submit-form" data-id="${esc(p.id)}">
          <b>提交拓展成果（zip + 说明）→ 管理员审核</b>
          <div class="form-row">
            <input class="input" name="title" placeholder="提交标题（必填）" style="width:200px" required />
            <input class="input" name="note" placeholder="改动说明 / 影响模块 / 自测结果" />
            <input type="file" name="file" accept=".zip" required />
            <button class="btn primary" type="submit">提交审核</button>
          </div>
        </form>`}
      </article>`;
    }).join("");

    box.querySelectorAll(".baseline-form").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const fd = new FormData(form); const file = fd.get("file");
      if (!(file instanceof File) || !file.size) return toast("请选择 zip 基线包", true);
      if (file.size > MAX_BASE_FILE_BYTES) return toast(`基线包过大（上限 ${Math.round(MAX_BASE_FILE_BYTES / 1048576)} MB）`, true);
      try {
        toast("正在上传基线包…");
        const base64 = await fileToBase64(file);
        await api(`/api/projects/${encodeURIComponent(form.dataset.id)}/baseline`, { body: { version: String(fd.get("version") || ""), note: String(fd.get("note") || ""), filename: file.name, base64 } });
        toast("基线包已上传并发布");
        await loadView();
      } catch (error) { toast(error.message, true); }
    }));
    box.querySelectorAll(".team-form").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const ids = Array.from(form.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => cb.value);
      try {
        await api(`/api/projects/${encodeURIComponent(form.dataset.id)}`, { method: "PATCH", body: { teamUserIds: ids } });
        toast(ids.length ? "可见团队已保存" : "已清空可见团队（仅管理员可见）");
        await loadView();
      } catch (error) { toast(error.message, true); }
    }));
    box.querySelectorAll(".submit-form").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const fd = new FormData(form); const file = fd.get("file");
      if (!(file instanceof File) || !file.size) return toast("请选择提交 zip 包", true);
      if (file.size > MAX_SUB_FILE_BYTES) return toast(`提交包过大（上限 ${Math.round(MAX_SUB_FILE_BYTES / 1048576)} MB）`, true);
      try {
        toast("正在上传提交…");
        const base64 = await fileToBase64(file);
        await api(`/api/projects/${encodeURIComponent(form.dataset.id)}/submissions`, { body: { title: String(fd.get("title") || ""), note: String(fd.get("note") || ""), filename: file.name, base64 } });
        toast("提交已发送，等待管理员审核");
        state.view = "my"; renderShell(); await loadView();
      } catch (error) { toast(error.message, true); }
    }));
  };

  document.getElementById("new-project")?.addEventListener("click", () => {
    document.getElementById("new-project-box").innerHTML = `
      <form class="card" id="np-form">
        <b>新建项目</b>
        <div class="form-row"><input class="input" name="name" placeholder="项目名称（必填）" required /><input class="input" name="code" placeholder="项目编号，如 PRJ-01（必填）" required /><input class="input" name="repo" placeholder="主体来源/仓库地址（可选）" /></div>
        <div class="form-row"><input class="input" name="description" placeholder="项目说明" /><button class="btn primary" type="submit">创建</button><button class="btn" type="button" id="np-cancel">取消</button></div>
        <textarea class="input" name="extensions" rows="2" placeholder="扩展点与接口约定（可选，写入基线包 extensions.md）"></textarea>
      </form>`;
    document.getElementById("np-cancel").addEventListener("click", () => { document.getElementById("new-project-box").innerHTML = ""; });
    document.getElementById("np-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const fd = new FormData(event.target);
      try {
        await api("/api/projects", { body: { name: fd.get("name"), code: fd.get("code"), repo: fd.get("repo"), description: fd.get("description"), extensions: fd.get("extensions") } });
        toast("项目已创建");
        await loadProjects();
        renderProjects();
      } catch (error) { toast(error.message, true); }
    });
  });
  draw();
}

/* ── 视图：提交审核 / 我的提交 ── */

async function renderSubmissions() {
  const admin = state.me?.role === "admin";
  const res = await api("/api/submissions");
  const list = res.submissions || [];
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head"><div><h2>${admin ? "提交审核" : "我的提交"}</h2><p class="muted">${admin ? "团队或 AI 上传的提交包（zip + 说明）；通过 / 退回并填写意见（退回必填）。" : "你上传的拓展成果与管理员审核结果。"}</p></div></div>
    <div class="cards">${list.length === 0 ? '<div class="empty">还没有提交。</div>' : list.map((s) => `
      <article class="card" data-id="${esc(s.id)}">
        <div class="card-head">
          <div><b>${esc(s.code)} · ${esc(s.title)}</b><div class="muted small">${esc(s.projectCode)} · ${esc(s.projectName)} · ${esc(s.authorName)}${s.teamName ? `（${esc(s.teamName)}）` : ""} · ${fmtTime(s.createdAt)}</div></div>
          <span class="tag ${s.status === "approved" ? "tag-ok" : s.status === "returned" ? "tag-bad" : "tag-wait"}">${s.status === "approved" ? "已通过" : s.status === "returned" ? "已退回" : "待审核"}</span>
        </div>
        ${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}
        <div class="kv"><span>文件：${esc(s.filename)} · ${fmtSize(s.size)}</span><a class="btn small" href="/api/submissions/${encodeURIComponent(s.id)}/download">下载提交包</a></div>
        ${s.review ? `<div class="review-box ${s.review.action === "approve" ? "ok" : "bad"}">${s.review.action === "approve" ? "通过" : "退回"} · ${esc(s.review.byName)} · ${fmtTime(s.review.at)}${s.review.comment ? `<div>${esc(s.review.comment)}</div>` : ""}</div>` : ""}
        ${admin && s.status === "submitted" ? `
        <div class="form-row review-row">
          <input class="input" placeholder="审核意见（退回时必填）" data-role="comment" />
          <button class="btn primary" data-act="approve">通过</button>
          <button class="btn danger" data-act="return">退回</button>
        </div>` : ""}
      </article>`).join("")}</div>`;
  main.querySelectorAll("[data-act]").forEach((btn) => btn.addEventListener("click", async () => {
    const card = btn.closest(".card");
    const id = card.dataset.id;
    const comment = card.querySelector('[data-role="comment"]')?.value || "";
    const action = btn.dataset.act;
    if (action === "return" && !comment.trim()) return toast("退回必须填写审核意见", true);
    try {
      await api(`/api/submissions/${encodeURIComponent(id)}/review`, { body: { action, comment } });
      toast(action === "approve" ? "已通过" : "已退回");
      await loadView();
    } catch (error) { toast(error.message, true); }
  }));
}

/* ── 视图：开发记录 / 项目记忆 ── */

async function renderRecords() {
  const pid = state.projectId;
  if (!pid) { document.getElementById("main").innerHTML = '<div class="empty">请先创建项目。</div>'; return; }
  const res = await api(`/api/projects/${encodeURIComponent(pid)}/records`);
  const records = (res.records || []).slice().reverse();
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head"><div><h2>开发记录</h2><p class="muted">append-only 开发日志（只增不改），供管理员审核与后续团队 / AI 理解项目。</p></div>${projectSelect()}</div>
    <form class="card" id="rec-form">
      <b>上传开发记录</b>
      <div class="form-row"><input class="input" name="title" placeholder="标题（必填）" required /><input class="input" name="tags" placeholder="标签（逗号分隔，可选）" /></div>
      <textarea class="input" name="content" rows="3" placeholder="改动范围、接口变化、验证方式、遗留事项…" required></textarea>
      <div class="form-row"><button class="btn primary" type="submit">上传</button></div>
    </form>
    <div class="cards">${records.length === 0 ? '<div class="empty">还没有开发记录。</div>' : records.map((r) => `
      <article class="card"><div class="card-head"><div><b>${esc(r.title)}</b><div class="muted small">${fmtTime(r.createdAt)} · ${esc(r.authorName)}${r.teamName ? `（${esc(r.teamName)}）` : ""} · ${r.source === "api" ? "接口写入" : r.source === "team" ? "团队上报" : "管理员录入"}</div></div><div class="tags">${(r.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div></div><div class="pre">${esc(r.content)}</div></article>`).join("")}</div>`;
  bindProjectSelect(renderRecords);
  document.getElementById("rec-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const fd = new FormData(event.target);
    try { await api(`/api/projects/${encodeURIComponent(pid)}/records`, { body: { title: fd.get("title"), content: fd.get("content"), tags: fd.get("tags") } }); toast("已上传"); await renderRecords(); } catch (error) { toast(error.message, true); }
  });
}

/* ── 视图：AI 收件箱中转（12-29：多台电脑的 AI 经 Web 端按目标投递 / 读取消息） ── */

async function renderInbox() {
  const pid = state.projectId;
  if (!pid) { document.getElementById("main").innerHTML = '<div class="empty">请先创建项目。</div>'; return; }
  const qs = new URLSearchParams();
  if (state.inboxStatus && state.inboxStatus !== "all") qs.set("status", state.inboxStatus);
  if (state.inboxFilter && state.inboxFilter !== "all") qs.set("inbox", state.inboxFilter);
  if (state.inboxCategory && state.inboxCategory !== "all") qs.set("category", state.inboxCategory);
  const res = await api(`/api/projects/${encodeURIComponent(pid)}/inbox${qs.toString() ? `?${qs.toString()}` : ""}`);
  const boxes = res.inboxes || [];
  const messages = res.messages || [];
  const main = document.getElementById("main");
  const boxOptions = boxes.map((b) => `<option value="${esc(b.inboxId)}"></option>`).join("");
  main.innerHTML = `
    <div class="page-head"><div><h2>AI 收件箱中转</h2><p class="muted">多台电脑上的 AI 各用带 <code>inbox.read</code> / <code>inbox.write</code> 的 API Key，经本 Web 端按目标收件箱投递与读取消息。接口：<code>/api/v1/project/&lt;项目id&gt;/inbox/*</code>（发送 <code>POST inbox/send</code>、读收件箱 <code>GET inbox/messages</code>、收件箱列表 <code>GET inbox/boxes</code>、状态 <code>PATCH inbox/messages/&lt;id&gt;</code>）。在「API 接口」生成 Key 时填收件箱标识即可绑定来源 / 目标地址。</p></div>${projectSelect()}</div>
    <div class="cards">${boxes.length === 0 ? '<div class="empty">还没有收件箱。到「API 接口」生成带收件箱权限的 Key（可填收件箱标识如 dev-a），或由 AI 首次发送消息即自动创建。</div>' : boxes.map((b) => `
      <article class="card">
        <div class="card-head"><div><b>${esc(b.inboxId)}</b><div class="muted small">最后消息 ${b.lastMessageAt ? fmtTime(b.lastMessageAt) : "—"} · 创建 ${fmtTime(b.createdAt)}</div></div><span class="tag ${b.unread > 0 ? "tag-wait" : "tag-ok"}">未读 ${b.unread} · 共 ${b.total}</span></div>
        <div class="kv"><span>已读 ${b.read} · 归档 ${b.archived}</span><button class="btn ghost small" data-inbox-filter="${esc(b.inboxId)}">${state.inboxFilter === b.inboxId ? "取消只看该收件箱" : "只看该收件箱"}</button></div>
      </article>`).join("")}</div>
    <form class="card" id="inbox-send-form">
      <b>发一条消息（手工测试 / 代发）</b>
      <div class="form-row">
        <input class="input" name="from" list="inbox-options" placeholder="来源标识 from（如 dev-a）" required />
        <input class="input" name="to" list="inbox-options" placeholder="目标标识 to（如 dev-b）" required />
        <select class="input" name="category" style="width:150px">${INBOX_CATEGORY_OPTIONS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
        <input class="input" name="subject" placeholder="主题（建议以 [分类] 开头）" />
      </div>
      <textarea class="input" name="body" rows="3" placeholder="消息正文…" required></textarea>
      <div class="form-row"><button class="btn primary" type="submit">发送到目标收件箱</button><span class="muted small">AI 请改用 API Key 调 <code>POST /api/v1/project/&lt;项目id&gt;/inbox/send</code>（来源固定为 Key 绑定的收件箱）</span></div>
      <datalist id="inbox-options">${boxOptions}</datalist>
    </form>
    <details class="card">
      <summary style="cursor:pointer;font-weight:600">接入说明：AI / 脚本怎么调（curl 示例）</summary>
      <p class="muted small">管理员在「API 接口」生成 Key：模板选「AI 收件箱中转」，填收件箱标识（如 dev-a / dev-b）；Key 绑定的收件箱就是来源 / 目标地址，不能冒用别人身份。</p>
      <pre class="pre">BASE=http://&lt;中心节点IP&gt;:8795
PID=&lt;项目id&gt;
# 电脑 A 的 AI（Key 绑定 inboxId=dev-a）→ 投递给电脑 B（dev-b）
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \\
  -H "Authorization: Bearer $KEY_A" -H "Content-Type: application/json" \\
  -d '{"to":"dev-b","subject":"接口联调","body":"请提供 schema","metadata":{"ticket":"T-1"}}'

# 电脑 B 的 AI（Key 绑定 inboxId=dev-b）→ 列表 / 收未读 / 标已读 / 回复
curl -s "$BASE/api/v1/project/$PID/inbox/boxes" -H "Authorization: Bearer $KEY_B"
curl -s "$BASE/api/v1/project/$PID/inbox/messages?status=unread&since=0" -H "Authorization: Bearer $KEY_B"
curl -s -X PATCH "$BASE/api/v1/project/$PID/inbox/messages/&lt;消息id&gt;" \\
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" -d '{"status":"read"}'
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \\
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" \\
  -d '{"to":"dev-a","body":"schema 已发","replyTo":"&lt;消息id&gt;"}'</pre>
    </details>
    <div class="card">
      <div class="card-head"><div><b>收件箱消息</b><div class="muted small">共 ${res.total ?? messages.length} 条${(state.inboxFilter !== "all" || state.inboxStatus !== "all" || state.inboxCategory !== "all") ? "（已筛选）" : ""}</div></div></div>
      <div class="form-row">
        <select class="input" id="inbox-filter" style="width:220px"><option value="all">全部收件箱</option>${boxes.map((b) => `<option value="${esc(b.inboxId)}"${state.inboxFilter === b.inboxId ? " selected" : ""}>${esc(b.inboxId)}</option>`).join("")}</select>
        <select class="input" id="inbox-status" style="width:160px">${[["all", "全部状态"], ["unread", "未读 unread"], ["read", "已读 read"], ["archived", "归档 archived"]].map(([value, label]) => `<option value="${value}"${state.inboxStatus === value ? " selected" : ""}>${label}</option>`).join("")}</select>
        <select class="input" id="inbox-category" style="width:170px"><option value="all">全部分类</option>${INBOX_CATEGORY_OPTIONS.map(([value, label]) => `<option value="${value}"${state.inboxCategory === value ? " selected" : ""}>${label}</option>`).join("")}</select>
      </div>
    </div>
    <div class="cards">${messages.length === 0 ? '<div class="empty">没有符合条件的消息。</div>' : messages.map((m) => `
      <article class="card" data-id="${esc(m.id)}">
        <div class="card-head"><div><b>${esc(m.subject || "（无主题）")}</b><div class="muted small">${esc(m.from)} → ${esc(m.to)} · ${fmtTime(m.createdAt)}${m.replyTo ? ` · 回复 ${esc(m.replyTo)}` : ""} · ${m.via === "web" ? "网页发送" : "API 发送"}</div></div><span class="tag">${esc(inboxCategoryLabel(m.category || "chat"))}</span><span class="tag ${m.status === "unread" ? "tag-wait" : m.status === "read" ? "tag-ok" : ""}">${esc(m.status)}</span></div>
        <div class="pre">${esc(m.body)}</div>
        ${m.metadata ? `<div class="muted small">附加数据：<code>${esc(JSON.stringify(m.metadata))}</code></div>` : ""}
        <div class="form-row">
          ${m.status !== "read" ? `<button class="btn small" data-msg-status="read" data-msg-id="${esc(m.id)}">标记已读</button>` : ""}
          ${m.status !== "unread" ? `<button class="btn ghost small" data-msg-status="unread" data-msg-id="${esc(m.id)}">标为未读</button>` : ""}
          ${m.status !== "archived" ? `<button class="btn small" data-msg-status="archived" data-msg-id="${esc(m.id)}">归档</button>` : ""}
          <select class="input" data-msg-category="${esc(m.id)}" style="width:140px" title="修改邮件分类">${INBOX_CATEGORY_OPTIONS.map(([value, label]) => `<option value="${value}"${(m.category || "chat") === value ? " selected" : ""}>${label}</option>`).join("")}</select>
        </div>
      </article>`).join("")}</div>`;
  bindProjectSelect(renderInbox);
  main.querySelector("#inbox-filter")?.addEventListener("change", (event) => { state.inboxFilter = event.target.value; void renderInbox(); });
  main.querySelector("#inbox-status")?.addEventListener("change", (event) => { state.inboxStatus = event.target.value; void renderInbox(); });
  main.querySelector("#inbox-category")?.addEventListener("change", (event) => { state.inboxCategory = event.target.value; void renderInbox(); });
  main.querySelectorAll("[data-inbox-filter]").forEach((btn) => btn.addEventListener("click", () => {
    state.inboxFilter = state.inboxFilter === btn.dataset.inboxFilter ? "all" : btn.dataset.inboxFilter;
    void renderInbox();
  }));
  document.getElementById("inbox-send-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const fd = new FormData(event.target);
    try {
      await api(`/api/projects/${encodeURIComponent(pid)}/inbox/send`, { body: { from: fd.get("from"), to: fd.get("to"), category: fd.get("category"), subject: fd.get("subject"), body: fd.get("body") } });
      toast("消息已投递到目标收件箱");
      await renderInbox();
    } catch (error) { toast(error.message, true); }
  });
  main.querySelectorAll("[data-msg-status]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      await api(`/api/projects/${encodeURIComponent(pid)}/inbox/messages/${encodeURIComponent(btn.dataset.msgId)}`, { method: "PATCH", body: { status: btn.dataset.msgStatus } });
      toast("消息状态已更新");
      await renderInbox();
    } catch (error) { toast(error.message, true); }
  }));
  main.querySelectorAll("[data-msg-category]").forEach((sel) => sel.addEventListener("change", async () => {
    try {
      await api(`/api/projects/${encodeURIComponent(pid)}/inbox/messages/${encodeURIComponent(sel.dataset.msgCategory)}`, { method: "PATCH", body: { category: sel.value } });
      toast("邮件分类已更新");
      await renderInbox();
    } catch (error) { toast(error.message, true); }
  }));
}

async function renderMemory() {
  const pid = state.projectId;
  if (!pid) { document.getElementById("main").innerHTML = '<div class="empty">请先创建项目。</div>'; return; }
  const admin = state.me?.role === "admin";
  const res = await api(`/api/projects/${encodeURIComponent(pid)}/memory`);
  const list = (res.memory || []).slice().reverse();
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head"><div><h2>项目记忆</h2><p class="muted">主档（甲方权威口径）与团队记忆；团队/接口提交的记忆为 proposed 提案，只有主档中 confirmed / authoritative 会随上下文给 AI。</p></div>${projectSelect()}</div>
    <form class="card" id="mem-form">
      <b>${admin ? "新增项目记忆" : "提交记忆提案"}</b>
      <div class="form-row">
        <input class="input" name="title" placeholder="标题（必填）" required />
        ${admin ? '<select class="input" name="scope" style="width:140px"><option value="master">甲方主档</option><option value="team">团队记忆</option></select><select class="input" name="authority" style="width:140px"><option value="authoritative">权威口径</option><option value="confirmed">已确认</option></select>' : ""}
      </div>
      <textarea class="input" name="content" rows="3" placeholder="记忆内容（口径、约定、接口规范…）" required></textarea>
      <div class="form-row"><button class="btn primary" type="submit">${admin ? "保存记忆" : "提交提案"}</button></div>
    </form>
    <div class="cards">${list.length === 0 ? '<div class="empty">还没有记忆条目。</div>' : list.map((m) => `
      <article class="card" data-id="${esc(m.id)}"><div class="card-head"><div><b>${esc(m.title)}</b><div class="muted small">${esc(m.scope === "master" ? "甲方主档" : "团队")} · ${esc(m.authority)} · ${esc(m.authorName)} · ${fmtTime(m.createdAt)}${m.reviewedByName ? ` · 由 ${esc(m.reviewedByName)} 处理` : ""}</div></div><span class="tag ${m.authority === "rejected" ? "tag-bad" : m.authority === "proposed" ? "tag-wait" : "tag-ok"}">${esc(m.authority)}</span></div><div class="pre">${esc(m.content)}</div>
      ${admin && m.authority === "proposed" ? `<div class="form-row"><button class="btn small" data-mem-act="confirm" data-mem-id="${esc(m.id)}">确认为已确认</button><button class="btn small" data-mem-act="authoritative" data-mem-id="${esc(m.id)}">设为权威</button><button class="btn danger small" data-mem-act="reject" data-mem-id="${esc(m.id)}">驳回</button></div>` : ""}
      </article>`).join("")}</div>`;
  bindProjectSelect(renderMemory);
  main.querySelectorAll("[data-mem-act]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      await api(`/api/projects/${encodeURIComponent(pid)}/memory/${encodeURIComponent(btn.dataset.memId)}`, { method: "PATCH", body: { action: btn.dataset.memAct } });
      toast("记忆状态已更新");
      await renderMemory();
    } catch (error) { toast(error.message, true); }
  }));
  document.getElementById("mem-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const fd = new FormData(event.target);
    const body = { title: fd.get("title"), content: fd.get("content") };
    if (admin) { body.scope = fd.get("scope"); body.authority = fd.get("authority"); }
    try { await api(`/api/projects/${encodeURIComponent(pid)}/memory`, { body }); toast(admin ? "记忆已保存" : "提案已提交"); await renderMemory(); } catch (error) { toast(error.message, true); }
  });
}

/* ── 视图：API 接口（管理员生成 Key + 权限） ── */

async function renderKeys() {
  const pid = state.projectId;
  if (!pid) { document.getElementById("main").innerHTML = '<div class="empty">请先创建项目。</div>'; return; }
  const res = await api(`/api/projects/${encodeURIComponent(pid)}/keys`);
  const keys = res.keys || [];
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head"><div><h2>API 接口与权限</h2><p class="muted">管理员生成 API Key 并决定权限（接口 = 下方 scope）：AI/脚本带 <code>Authorization: Bearer tck_…</code> 调 <code>/api/v1/project/&lt;项目id&gt;/*</code>，服务端逐接口校验权限、到期与吊销。原 Key 只在创建时显示一次。</p></div>${projectSelect()}</div>
    <form class="card" id="key-form">
      <b>生成 API Key</b>
      <div class="form-row">
        <input class="input" name="label" placeholder="用途名称，如：外部团队 AI / 容器智能体" required />
        <input class="input" name="inboxId" placeholder="AI 收件箱标识（可选，如 dev-a；来源/目标地址）" />
        <select class="input" name="template" style="width:230px">${state.templates.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join("")}<option value="custom">自定义权限</option></select>
        <select class="input" name="expiresInDays" style="width:130px"><option value="0">永不过期</option><option value="7">7 天</option><option value="30" selected>30 天</option><option value="90">90 天</option></select>
      </div>
      <p class="muted small">给多台电脑上的 AI 互相发消息：模板选「AI 收件箱中转」并填一个收件箱标识（1~48 位字母/数字/._-）；不填则用 <code>key-&lt;keyid&gt;</code>。同一标识的多个 Key 共享同一收件箱。</p>
      <div class="scope-grid" id="scope-grid">${state.scopes.map((s) => `<label class="scope-item"><input type="checkbox" value="${esc(s.id)}" /><span><b>${esc(s.label)}</b><small>${esc(s.desc)}</small></span></label>`).join("")}</div>
      <div class="form-row"><button class="btn primary" type="submit">生成 Key</button></div>
      ${state.issuedKey && state.issuedKey.projectId === pid ? `<div class="key-issued"><b>API Key 已生成（只显示这一次，请立即复制保存）：</b><code>${esc(state.issuedKey.token)}</code><button class="btn small" type="button" id="copy-key">复制</button></div>` : ""}
    </form>
    <div class="cards">${keys.length === 0 ? '<div class="empty">还没有 API Key。</div>' : keys.map((k) => {
      const expired = k.expiresAt && k.expiresAt <= Date.now();
      /* fail-closed：scopes 缺失/为空 = 无任何接口权限（与 server 的 need() 同口径）。 */
      const scopes = Array.isArray(k.scopes) ? k.scopes : [];
      const scopeLabels = scopes.length === 0 ? [] : (scopes.length === state.scopes.length ? ["全部权限"] : state.scopes.filter((s) => scopes.includes(s.id)).map((s) => s.label));
      return `<article class="card" data-id="${esc(k.id)}">
        <div class="card-head"><div><b>${esc(k.label)}</b><div class="muted small">${esc(k.prefix)}… · 创建 ${fmtTime(k.createdAt)} · ${esc(k.createdByName || "")}${k.expiresAt ? ` · 至 ${fmtTime(k.expiresAt)}` : " · 永不过期"}${k.inboxId || scopes.some((s) => String(s).startsWith("inbox.")) ? ` · 收件箱 ${esc(k.inboxId || `key-${k.id}`)}` : ""}</div></div>
        <span class="tag ${k.revokedAt ? "tag-bad" : expired ? "tag-wait" : "tag-ok"}">${k.revokedAt ? "已吊销" : expired ? "已过期" : "有效"}</span></div>
        <div class="tags">${scopeLabels.length ? scopeLabels.map((label) => `<span class="tag">${esc(label)}</span>`).join("") : '<span class="tag tag-bad">无权限</span>'}</div>
        <div class="kv"><span>调用次数：${k.usageCount || 0} · 最近使用：${k.lastUsedAt ? fmtTime(k.lastUsedAt) : "未使用"}</span>${!k.revokedAt ? `<button class="btn danger small" data-revoke="${esc(k.id)}">吊销</button>` : ""}</div>
      </article>`;
    }).join("")}</div>`;
  bindProjectSelect(renderKeys);

  const checkboxes = Array.from(main.querySelectorAll('#scope-grid input[type="checkbox"]'));
  const tplSel = main.querySelector('#key-form select[name="template"]');
  const applyTemplate = () => {
    const tpl = state.templates.find((t) => t.id === tplSel.value);
    if (!tpl) return;
    checkboxes.forEach((cb) => { cb.checked = tpl.scopes.includes(cb.value); });
  };
  applyTemplate();
  tplSel.addEventListener("change", () => { if (tplSel.value !== "custom") applyTemplate(); });
  checkboxes.forEach((cb) => cb.addEventListener("change", () => { tplSel.value = "custom"; }));

  document.getElementById("key-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fd = new FormData(event.target);
    const scopes = checkboxes.filter((cb) => cb.checked).map((cb) => cb.value);
    if (scopes.length === 0) return toast("至少勾选一项接口权限", true);
    try {
      const res = await api(`/api/projects/${encodeURIComponent(pid)}/keys`, { body: { label: fd.get("label"), inboxId: String(fd.get("inboxId") || "").trim(), template: tplSel.value, scopes, expiresInDays: Number(fd.get("expiresInDays") || 0) } });
      state.issuedKey = { projectId: pid, token: res.token };
      toast("API Key 已生成（只显示这一次）");
      await renderKeys();
    } catch (error) { toast(error.message, true); }
  });
  main.querySelector("#copy-key")?.addEventListener("click", () => { void navigator.clipboard?.writeText(state.issuedKey?.token || "").then(() => toast("已复制")); });
  main.querySelectorAll("[data-revoke]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!window.confirm("吊销后该 API Key 立即失效，确定？")) return;
    try { await api(`/api/projects/${encodeURIComponent(pid)}/keys/${encodeURIComponent(btn.dataset.revoke)}`, { method: "DELETE" }); toast("已吊销"); await renderKeys(); } catch (error) { toast(error.message, true); }
  }));
}

/* ── 视图：成员 / 审计 ── */

async function renderUsers() {
  const res = await api("/api/admin/users");
  const users = res.users || [];
  const main = document.getElementById("main");
  main.innerHTML = `
    <div class="page-head"><div><h2>成员</h2><p class="muted">管理员可为外部团队创建登录账号（团队账号只能下载、提交、上传记录与记忆提案）。</p></div></div>
    <form class="card" id="user-form">
      <b>新增账号</b>
      <div class="form-row">
        <input class="input" name="username" placeholder="用户名（小写字母/数字开头）" required />
        <input class="input" name="displayName" placeholder="显示名" />
        <input class="input" name="teamName" placeholder="团队名，如 星辰软件" />
        <input class="input" name="password" type="password" placeholder="初始密码（至少6位）" required />
        <select class="input" name="role" style="width:120px"><option value="team">团队</option><option value="admin">管理员</option></select>
        <button class="btn primary" type="submit">创建</button>
      </div>
    </form>
    <div class="cards">${users.map((u) => `
      <article class="card" data-id="${esc(u.id)}"><div class="card-head"><div><b>${esc(u.displayName || u.username)}</b><div class="muted small">@${esc(u.username)}${u.teamName ? ` · ${esc(u.teamName)}` : ""} · ${u.role === "admin" ? "管理员" : "团队"}${u.enabled ? "" : " · 已停用"}</div></div>
      <div class="row-actions">${u.id !== state.me?.id ? `<button class="btn small" data-reset="${esc(u.id)}">重置密码</button><button class="btn small" data-toggle="${esc(u.id)}" data-enabled="${u.enabled ? "1" : "0"}">${u.enabled ? "停用" : "启用"}</button><button class="btn danger small" data-del="${esc(u.id)}">删除</button>` : '<span class="tag">当前登录</span>'}</div></div></article>`).join("")}</div>`;
  document.getElementById("user-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const fd = new FormData(event.target);
    try { await api("/api/admin/users", { body: { username: fd.get("username"), displayName: fd.get("displayName"), teamName: fd.get("teamName"), password: fd.get("password"), role: fd.get("role") } }); toast("账号已创建"); await renderUsers(); } catch (error) { toast(error.message, true); }
  });
  main.querySelectorAll("[data-reset]").forEach((btn) => btn.addEventListener("click", async () => {
    const next = window.prompt("输入新密码（至少 6 位；重置后该账号旧会话立即失效）：");
    if (next === null) return;
    if (next.length < 6) return toast("密码至少 6 位", true);
    try {
      await api(`/api/admin/users/${encodeURIComponent(btn.dataset.reset)}`, { method: "PATCH", body: { password: next } });
      toast("密码已重置");
    } catch (error) { toast(error.message, true); }
  }));
  main.querySelectorAll("[data-toggle]").forEach((btn) => btn.addEventListener("click", async () => {
    const enabled = btn.dataset.enabled !== "1";
    if (!enabled && !window.confirm("停用后该账号无法登录、现有会话立即失效，确定？")) return;
    try {
      await api(`/api/admin/users/${encodeURIComponent(btn.dataset.toggle)}`, { method: "PATCH", body: { enabled } });
      toast(enabled ? "账号已启用" : "账号已停用");
      await renderUsers();
    } catch (error) { toast(error.message, true); }
  }));
  main.querySelectorAll("[data-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!window.confirm("删除该账号及其会话？")) return;
    try { await api(`/api/admin/users/${encodeURIComponent(btn.dataset.del)}`, { method: "DELETE" }); toast("已删除"); await renderUsers(); } catch (error) { toast(error.message, true); }
  }));
}

async function renderAudit() {
  const res = await api("/api/audit");
  const rows = res.audits || [];
  const main = document.getElementById("main");
  main.innerHTML = `<div class="page-head"><div><h2>审计</h2><p class="muted">最近 100 条操作记录（含 API Key 使用 / 生成 / 吊销、提交审核、账号与基线操作）。</p></div></div>
    <div class="card">${rows.length === 0 ? '<div class="empty">暂无记录。</div>' : rows.map((a) => `<div class="audit-row"><span class="muted">${fmtTime(a.at)}</span><code>${esc(a.action)}</code><span>${esc(a.detail)}</span><span class="muted">${esc(a.actor)}</span></div>`).join("")}</div>`;
}

/* ── 启动 ── */

async function boot() {
  try {
    const status = await api("/api/status");
    if (!status.bootstrapped) return renderGate("setup");
    if (!status.authenticated || !status.user) return renderGate("login");
    state.me = status.user;
    if (!["projects", "review", "my", "records", "memory", "keys", "users", "audit"].includes(state.view)) state.view = "projects";
    if (!navItems().some(([id]) => id === state.view)) state.view = "projects";
    renderShell();
    await loadView();
  } catch (error) {
    app.innerHTML = `<div class="gate"><div class="gate-card"><h1>无法连接团队协作服务</h1><p class="muted">${esc(error.message)}</p></div></div>`;
  }
}

void boot();
