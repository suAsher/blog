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
  try {
    await loadAccounts();
  } catch (error) {
    adminStatus.textContent = errorMessage(error);
  }
});
