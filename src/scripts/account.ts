import { requestJSON } from "../lib/documents";
import { currentUser, ROLE_LABELS, type Role } from "../lib/session";
import { errorMessage } from "./manage/utilities";

interface Account {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** 16 characters from an unambiguous alphabet: about 90 bits of entropy. */
export function generatePassword(length = 16): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(values, (v) => alphabet[v % alphabet.length]).join("");
}

// ---- Own password ----
const passwordForm = $<HTMLFormElement>("password-form");
const passwordStatus = $("password-status");
passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const current = $<HTMLInputElement>("password-current").value;
  const next = $<HTMLInputElement>("password-next").value;
  if (next !== $<HTMLInputElement>("password-confirm").value) {
    passwordStatus.textContent = "两次输入的新密码不一致。";
    return;
  }
  const submit = passwordForm.querySelector("button")!;
  submit.disabled = true;
  passwordStatus.textContent = "正在保存…";
  try {
    await requestJSON("/api/account/password", json("POST", { currentPassword: current, newPassword: next }));
    passwordForm.reset();
    passwordStatus.textContent = "密码已修改，其他设备需要重新登录。";
  } catch (error) {
    passwordStatus.textContent = errorMessage(error);
  } finally {
    submit.disabled = false;
  }
});

// ---- Administration ----
const adminStatus = $("admin-status");
const rows = $("account-rows");
let selfId = "";

function roleSelect(account: Account): HTMLSelectElement {
  const select = document.createElement("select");
  select.setAttribute("aria-label", `${account.username} 的角色`);
  for (const role of ["admin", "editor", "reader"] as Role[]) {
    select.append(new Option(ROLE_LABELS[role], role, false, role === account.role));
  }
  select.disabled = account.id === selfId;
  select.addEventListener("change", () =>
    act(() => requestJSON(`/api/users/${account.id}`, json("PATCH", { role: select.value })), `已将 ${account.username} 设为${ROLE_LABELS[select.value as Role]}。`));
  return select;
}

function button(label: string, handler: () => void, danger = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = danger ? "button account-danger" : "button";
  b.textContent = label;
  b.addEventListener("click", handler);
  return b;
}

function row(account: Account): HTMLTableRowElement {
  const tr = document.createElement("tr");
  if (account.disabled) tr.className = "is-disabled";
  const name = document.createElement("td");
  name.textContent = account.username;
  if (account.id === selfId) {
    const me = document.createElement("span");
    me.className = "account-self";
    me.textContent = "（我）";
    name.append(me);
  }
  const role = document.createElement("td");
  role.append(roleSelect(account));
  const state = document.createElement("td");
  state.textContent = account.disabled ? "已停用" : "正常";
  const actions = document.createElement("td");
  actions.className = "account-row-actions";
  if (account.id !== selfId) {
    const group = document.createElement("div");
    actions.append(group);
    group.append(
      button("重置密码", () => {
        const password = generatePassword();
        if (!confirm(`为 ${account.username} 重置密码？对方的所有登录会失效。`)) return;
        void act(() => requestJSON(`/api/users/${account.id}`, json("PATCH", { password })),
          `${account.username} 的新密码：${password}（只显示这一次，请转告对方）`);
      }),
      button(account.disabled ? "启用" : "停用", () =>
        act(() => requestJSON(`/api/users/${account.id}`, json("PATCH", { disabled: !account.disabled })),
          `${account.username} 已${account.disabled ? "启用" : "停用"}。`)),
      button("删除", () => {
        if (!confirm(`永久删除账号 ${account.username}？文档不会受影响，此操作无法撤销。`)) return;
        void act(() => requestJSON(`/api/users/${account.id}`, { method: "DELETE" }), `已删除 ${account.username}。`);
      }, true),
    );
  }
  tr.append(name, role, state, actions);
  return tr;
}

async function act(task: () => Promise<unknown>, done: string) {
  adminStatus.textContent = "正在保存…";
  try {
    await task();
    await loadAccounts();
    adminStatus.textContent = done;
  } catch (error) {
    adminStatus.textContent = errorMessage(error);
    await loadAccounts();
  }
}

async function loadAccounts() {
  const data = await requestJSON<{ accounts: Account[]; self: string }>("/api/users");
  selfId = data.self;
  rows.replaceChildren(...data.accounts.map(row));
}

const createForm = $<HTMLFormElement>("create-form");
const createStatus = $("create-status");
const createPassword = $<HTMLInputElement>("create-password");
$("create-generate").addEventListener("click", () => { createPassword.value = generatePassword(); });
createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = $<HTMLInputElement>("create-username").value.trim();
  const role = $<HTMLSelectElement>("create-role").value;
  const password = createPassword.value;
  const submit = createForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  submit.disabled = true;
  createStatus.textContent = "正在创建…";
  try {
    await requestJSON("/api/users", json("POST", { username, role, password }));
    createForm.reset();
    createStatus.textContent = `已创建 ${username}（${ROLE_LABELS[role as Role]}）。初始密码：${password}，请转告对方登录后修改。`;
    await loadAccounts();
  } catch (error) {
    createStatus.textContent = errorMessage(error);
  } finally {
    submit.disabled = false;
  }
});

// ---- Requests for an account ----
interface JoinRequest { id: string; username: string; contact: string; note: string; at: string }
const requestRows = $("request-rows");
const requestStatus = $("request-status");
const el = (tag: string, text = "", className = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};

async function loadRequests() {
  const data = await requestJSON<{ requests: JoinRequest[]; notice: string }>("/api/requests");
  requestRows.replaceChildren(...data.requests.map((request) => {
    const li = el("li"), who = el("div"), answer = el("div", "", "request-answer");
    who.append(el("b", request.username), el("p", `${request.contact} · ${new Date(request.at).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}`));
    if (request.note) who.append(el("p", request.note));
    const settle = async (method: string, said: string) => {
      answer.querySelectorAll("button").forEach((b) => { b.disabled = true; });
      try { await requestJSON(`/api/requests/${request.id}`, { method }); requestStatus.textContent = said; }
      catch (error) { requestStatus.textContent = errorMessage(error); }
      await Promise.all([loadRequests(), loadAccounts()]);
    };
    const grant = button("通过", () => void settle("POST", `${request.username} 现在可以登录了，角色是读者。`));
    grant.classList.add("button-primary");
    answer.append(grant, button("不通过", () => { if (confirm(`不通过 ${request.username} 的申请？联系方式会一起删除。`)) void settle("DELETE", `没有通过 ${request.username} 的申请。`); }));
    li.append(who, answer);
    return li;
  }));
  dispatchEvent(new CustomEvent("asher:requests", { detail: data.requests.length }));
  if (!data.requests.length) requestRows.append(el("li", "没有等待处理的申请", "is-none"));
  noticeStatus.textContent = data.notice ? `正在发到${data.notice}` : "";
  $("notice-off").hidden = !data.notice;
}

const noticeStatus = $("notice-status");
const noticeAddress = $<HTMLInputElement>("notice-address");
async function saveNotice(address: string, said: string) {
  noticeStatus.textContent = address ? "正在试发…" : "正在保存…";
  try {
    await requestJSON("/api/requests/notice", json("PUT", { address }));
    noticeAddress.value = "";
    await loadRequests();
    noticeStatus.textContent = said;
  } catch (error) {
    noticeStatus.textContent = errorMessage(error);
  }
}
$<HTMLFormElement>("notice-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const address = noticeAddress.value.trim();
  if (address) void saveNotice(address, "试发成功，去看看收到没有。");
});
$("notice-off").addEventListener("click", () => void saveNotice("", "已停用，申请只在这里显示。"));

// ---- What somebody without an account may see ----
const STATES = [["whole", "读全文"], ["part", "读三分之一"], ["title", "只看标题"], ["none", "不显示"]] as const;
const visitorSave = $<HTMLButtonElement>("visitor-save");
const visitorStatus = $("visitor-status");
const visitorDoors = $<HTMLInputElement>("visitor-doors");
type Visitor = { groups: { name: string; count: number; state: string }[]; doors: string };
let groups: Visitor["groups"] = [];
visitorDoors.addEventListener("change", () => { visitorSave.disabled = false; visitorStatus.textContent = ""; });
function showGroups() {
  $("visitor-rows").replaceChildren(...groups.map((group, index) => {
    const li = el("li"), name = el("span", group.name), pick = el("fieldset", "", "visitor-pick"), legend = el("legend", group.name, "sr-only");
    name.append(el("small", `${group.count} 篇`));
    pick.append(legend, ...STATES.map(([state, label]) => {
      const one = el("label"), input = document.createElement("input");
      input.type = "radio"; input.name = `visitor-${index}`; input.value = state; input.checked = group.state === state;
      input.addEventListener("change", () => { group.state = state; visitorSave.disabled = false; visitorStatus.textContent = ""; });
      one.append(input, el("span", label));
      return one;
    }));
    li.append(name, pick);
    return li;
  }));
}
visitorSave.addEventListener("click", async () => {
  visitorSave.disabled = true;
  visitorStatus.textContent = "正在保存…";
  try {
    ({ groups } = await requestJSON<Visitor>("/api/visitor", json("PUT", { groups: Object.fromEntries(groups.map(({ name, state }) => [name, state])), doors: visitorDoors.checked ? "open" : "title" })));
    showGroups();
    visitorStatus.textContent = "已保存，公开页马上生效。";
  } catch (error) {
    visitorSave.disabled = false;
    visitorStatus.textContent = errorMessage(error);
  }
});

void currentUser().then(async (user) => {
  const who = $("account-who");
  if (!user) {
    who.textContent = "无法读取账号信息，请刷新页面。";
    return;
  }
  who.textContent = `当前登录：${user.username} · ${ROLE_LABELS[user.role]}`;
  (passwordForm.elements.namedItem("username") as HTMLInputElement).value = user.username;
  if (user.role !== "admin") return;
  $("admin-section").hidden = false;
  $("requests").hidden = false;
  $("visitor").hidden = false;
  if (location.hash === "#requests") $("requests").scrollIntoView();
  await Promise.all([
    loadAccounts().catch((error) => { adminStatus.textContent = errorMessage(error); }),
    loadRequests().catch((error) => { requestStatus.textContent = errorMessage(error); }),
    requestJSON<Visitor>("/api/visitor").then((data) => { groups = data.groups; visitorDoors.checked = data.doors !== "title"; showGroups(); }).catch((error) => { visitorStatus.textContent = errorMessage(error); }),
  ]);
});
