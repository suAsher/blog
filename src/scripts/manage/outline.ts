import type { ArticleOutline, Section } from "./outline-model";

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const message = (err: unknown) =>
  err instanceof Error ? err.message : "无法解析文章大纲，原文已保留。";

export function setupOutline(
  source: HTMLTextAreaElement,
  editable: () => boolean,
  notice: (message: string, error?: boolean) => void,
) {
  const open = button("open-outline");
  const restore = button("undo-outline");
  const dialog = document.getElementById("outline-dialog") as HTMLDialogElement;
  const list = document.getElementById("outline-list")!;
  const status = document.getElementById("outline-status")!;
  const apply = button("outline-apply");
  const undo = button("outline-undo");
  const redo = button("outline-redo");
  let generation = 0;
  let model: ArticleOutline;
  let original = "";
  let selected: Section | undefined;
  let backup:
    { before: string; after: string; start: number; end: number } | undefined;
  let items: Section[] = [];

  function sync() {
    if (backup && source.value !== backup.after) backup = undefined;
    restore.hidden = !backup;
    open.disabled = restore.disabled = !editable();
    if (!dialog.open) return;
    const stale = !editable() || source.value !== original;
    apply.disabled = stale || !items.some((item, i) => item.id !== i);
    if (stale)
      status.textContent = "正文或保存状态已变化，请关闭大纲并检查工作稿。";
  }

  function reset() {
    generation++;
    dialog.close();
    backup = undefined;
    restore.hidden = true;
    list.replaceChildren();
    items = [];
    selected = undefined;
    original = "";
  }

  function write(value: string, start: number, end = start) {
    dialog.close();
    source.setRangeText(value, 0, source.value.length);
    source.setSelectionRange(start, end);
    source.dispatchEvent(new Event("input", { bubbles: true }));
  }

  restore.onclick = () => {
    if (editable() && backup && source.value === backup.after)
      write(backup.before, backup.start, backup.end);
  };
  function undoApplied(event: KeyboardEvent) {
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      event.key.toLowerCase() === "z" &&
      backup &&
      source.value === backup.after &&
      editable()
    ) {
      event.preventDefault();
      restore.click();
    }
  }
  source.addEventListener("keydown", undoApplied);
  open.addEventListener("keydown", undoApplied);

  apply.onclick = () => {
    sync();
    if (apply.disabled) return;
    try {
      const { value, caret } = model.result(selected);
      backup = {
        before: original,
        after: value,
        start: source.selectionStart,
        end: source.selectionEnd,
      };
      write(value, caret);
      notice("已应用新顺序。继续编辑之前可以点「撤销编排」，之后仍可从历史版本找回原来的顺序。");
    } catch (err) {
      status.textContent = message(err);
    }
  };

  const rowFor = (item: Section) =>
    list.querySelector<HTMLElement>('[data-section="' + item.id + '"]')!;
  function render(item?: Section) {
    selected = item;
    items = model.items;
    const rows = items.map((section) => {
      const row = document.createElement("li");
      row.dataset.section = String(section.id);
      row.style.setProperty("--depth", String(section.depth));
      const grip = document.createElement("span");
      grip.className = "outline-grip";
      grip.setAttribute("aria-hidden", "true");
      const level = document.createElement("span");
      level.className = "outline-level";
      level.textContent = "H" + section.level;
      const name = document.createElement("button");
      name.className = "outline-name";
      name.type = "button";
      name.title = name.textContent = section.title || "无标题";
      name.setAttribute("aria-label", level.textContent + " " + name.title);
      name.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      name.onclick = () => name.focus();
      row.append(grip, level, name);
      let movable = false;
      for (const step of [-1, 1]) {
        const control = document.createElement("button");
        const neighbor = model.adjacent(section, step);
        if (neighbor) movable = true;
        control.className = "outline-arrow";
        control.type = "button";
        control.disabled = !neighbor;
        control.textContent = step < 0 ? "↑" : "↓";
        control.setAttribute(
          "aria-label",
          (step < 0 ? "上移" : "下移") + name.title,
        );
        control.onclick = () => shift(section, step);
        row.append(control);
      }
      if (!movable) row.classList.add("fixed-section");
      return row;
    });
    list.replaceChildren(...rows);
    undo.disabled = !model.canUndo;
    redo.disabled = !model.canRedo;
    if (item) {
      const row = rowFor(item);
      row.querySelector("button")!.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
      status.textContent =
        "已调整「" + (item.title || "无标题") + "」，应用后自动保存工作稿。";
    }
    sync();
  }

  function shift(item: Section, step: number) {
    const neighbor = model.adjacent(item, step);
    if (neighbor && model.move(item, neighbor, step > 0)) render(item);
    else status.textContent = "这个方向没有可交换的同级小节。";
  }

  open.onclick = async () => {
    const version = ++generation;
    try {
      const { ArticleOutline } = await import("./outline-model");
      if (version !== generation || !editable()) return;
      original = source.value;
      model = new ArticleOutline(original);
      status.textContent = "";
      render();
      document.getElementById("outline-count")!.textContent =
        items.length + " 个小节";
      document.getElementById("outline-empty")!.hidden = items.length > 0;
      list.hidden = !items.length;
      if (items.length)
        status.textContent = items.some((item) => model.adjacent(item, 1))
          ? "应用前不会改动正文。"
          : "需要在同一父标题下添加至少两个同级标题才能调整顺序。";
      dialog.showModal();
      list.scrollTop = 0;
      sync();
    } catch (err) {
      notice(message(err), true);
    }
  };

  const itemAt = (element: Element | null) => {
    const row = element?.closest<HTMLElement>("[data-section]");
    if (row)
      return items.find((item) => item.id === Number(row.dataset.section));
  };
  button("outline-cancel").onclick = button("outline-close").onclick = () =>
    dialog.close();
  undo.onclick = () => render(model.undo());
  redo.onclick = () => render(model.undo(true));
  dialog.onkeydown = (event) => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      (event.shiftKey ? redo : undo).click();
    }
    const item = itemAt(event.target as Element);
    if (!item || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === "ArrowUp" ? -1 : 1;
    if (event.altKey) shift(item, step);
    else {
      const next = items[items.indexOf(item) + step];
      if (next) rowFor(next).querySelector("button")!.focus();
    }
  };

  // Pointer capture also covers pens and touch. Only the handle suppresses
  // native scrolling on touch screens. The drop line brackets whole subtrees.
  let drag: { item: Section; id: number; x: number; y: number } | undefined;
  let frame = 0;
  let marker: HTMLElement | undefined;
  function locate() {
    marker?.removeAttribute("data-drop");
    if (!drag) return;
    const { item, x, y } = drag;
    const over = itemAt(document.elementFromPoint(x, y));
    const target = over && model.target(item, over);
    if (!target) return;
    const after = items.indexOf(item) < items.indexOf(target);
    marker = rowFor(model.edge(target, after));
    marker.dataset.drop = after ? "after" : "before";
    return { target, after };
  }
  function autoScroll() {
    if (!drag) return;
    const box = list.getBoundingClientRect();
    const speed = drag.y < box.top + 30 ? -8 : drag.y > box.bottom - 30 ? 8 : 0;
    if (speed) {
      list.scrollTop += speed;
      locate();
    }
    frame = requestAnimationFrame(autoScroll);
  }
  list.onpointerdown = (event) => {
    const target = event.target as HTMLElement;
    const item = itemAt(target);
    if (
      drag ||
      !item ||
      event.button !== 0 ||
      target.closest(".fixed-section") ||
      !(
        target.closest(".outline-grip") ||
        (event.pointerType === "mouse" && target.closest(".outline-name"))
      )
    )
      return;
    event.preventDefault();
    drag = { item, id: event.pointerId, x: event.clientX, y: event.clientY };
    rowFor(item).classList.add("moving");
    list.setPointerCapture(event.pointerId);
    frame = requestAnimationFrame(autoScroll);
  };
  list.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    locate();
  };
  function stopDrag() {
    if (!drag) return;
    cancelAnimationFrame(frame);
    marker?.removeAttribute("data-drop");
    list.querySelector(".moving")?.classList.remove("moving");
    drag = undefined;
  }
  list.onpointerup = (event) => {
    if (drag?.id !== event.pointerId) return;
    const item = drag.item;
    const drop = locate();
    stopDrag();
    if (drop && model.move(item, drop.target, drop.after)) render(item);
    else rowFor(item).querySelector("button")!.focus();
  };
  list.onlostpointercapture = list.onpointercancel = stopDrag;
  dialog.onclose = stopDrag;
  return { reset, sync };
}
