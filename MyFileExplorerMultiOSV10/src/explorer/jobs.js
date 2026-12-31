// Long file work: a bar with a stop button, shown only when it takes a moment.
import { invoke, on } from "../core/api.js";
import { size } from "../core/format.js";
import { t } from "../core/i18n.js";
import { el } from "../ui/dom.js";
import { line } from "../ui/icons.js";

const QUIET = 400;
let serial = 0;
const bars = new Map();

export function startJobs(root, label) {
  on("job", ({ id, done, total, current }) => {
    const bar = bars.get(id);
    if (!bar) return;
    bar.node.querySelector(".job-name").textContent = `${bar.title} ${current}`;
    bar.node.querySelector(".job-size").textContent = total ? `${size(done)} / ${size(total)}` : "";
    const fill = bar.node.querySelector(".job-bar span");
    fill.style.width = total ? `${Math.min(100, (done / total) * 100)}%` : "100%";
    fill.classList.toggle("endless", !total);
  });
  /** Runs `work(id)` with a bar titled `title`. */
  return async function job(title, work) {
    serial += 1;
    const id = `${label}-${serial}`;
    const stop = el("button.tool.job-stop", { type: "button", title: t("cancel"), "aria-label": t("cancel"), html: line("close"), onclick: () => invoke("cancel_job", { job: id }) });
    const node = el("div.job", {}, el("span.job-name", {}, title), el("span.job-size"), el("span.job-bar", {}, el("span.endless")), stop);
    bars.set(id, { node, title });
    const timer = setTimeout(() => root.append(node), QUIET);
    try {
      return await work(id);
    } finally {
      clearTimeout(timer);
      node.remove();
      bars.delete(id);
    }
  };
}
