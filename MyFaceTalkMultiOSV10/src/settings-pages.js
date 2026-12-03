// The settings pages (General, Network, Devices, About) with their tab bar. The desktop shows them in
// their own window (settings.html → settings-window.js); the web version shows them in a dialog.
//
// ctx: {
//   state()            → { settings, addresses, listen, version, mode } as they are now
//   save(patch, quiet) → saves settings in the core (resolves when done)
//   toast(text, kind)  → a short message
//   onLanguage()       → the language was changed (the caller redraws everything in it)
// }

import { host } from "./host.js";
import { language, t } from "./i18n.js";
import { icon } from "./icons.js";
import { RESOLUTIONS, audioConstraints, videoConstraints, withMicGain } from "./media-settings.js";
import { RING_STYLES, startTone } from "./ringtone.js";
import { copyable, h, iconSelect, stepper, toggle } from "./ui.js";
import { esc, validPort } from "./util.js";

/** Tab id → its icon; each tab has its own picture (none is the Settings gear). */
export const SETTINGS_TABS = [
  ["general", "sliders"],
  ["network", "network"],
  ["devices", "devices"],
  ["about", "info"],
];

const $ = (sel, root) => root.querySelector(sel);

/**
 * Lists cameras, microphones and speakers. Browsers hide device ids and names until the page may use
 * the camera or microphone, so then it asks once (and stops at once) and lists again — otherwise only
 * "Default" could be chosen.
 */
async function listDevices() {
  const enumerate = () => navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? Promise.resolve([]);
  let devices = await enumerate();
  const hidden = (kind) => devices.some((d) => d.kind === kind) && !devices.some((d) => d.kind === kind && d.label);
  if (hidden("audioinput") || hidden("videoinput")) {
    const ask = async (constraints) => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        for (const track of stream.getTracks()) track.stop();
        return true;
      } catch {
        return false;
      }
    };
    // Both at once; if one is missing or busy, each on its own.
    if (!(await ask({ audio: true, video: true }))) {
      await ask({ audio: true });
      await ask({ video: true });
    }
    devices = await enumerate();
  }
  return devices;
}

export function settingsView(ctx, startTab = "general") {
  const el = h(`<div class="settings">
      <nav class="settings-tabs">
        ${SETTINGS_TABS.map(([id, ic]) => `<button class="stab" data-tab="${id}" title="${esc(t(id))}">${icon(ic, 18)}<span>${esc(t(id))}</span></button>`).join("")}
      </nav>
      <div class="settings-page"></div></div>`);
  const S = () => ctx.state();
  const save = (patch, quiet) => ctx.save(patch, quiet);
  let current = startTab;
  let testStream = null;
  let testMixer = null;
  let shown = 0;
  const stopTest = () => {
    testMixer?.stop();
    testMixer = null;
    for (const tr of testStream?.getTracks() ?? []) tr.stop();
    testStream = null;
  };
  const pages = {
    general: (page) => {
      const s = S().settings;
      page.appendChild(h(`<div class="set-row"><span>${icon("monitor", 18)}${esc(t("theme"))}</span></div>`)).appendChild(
        iconSelect({
          value: s.theme,
          options: [
            { value: "system", label: t("themeSystem"), icon: "monitor" },
            { value: "light", label: t("themeLight"), icon: "sun" },
            { value: "dark", label: t("themeDark"), icon: "moon" },
          ],
          onChange: (theme) => save({ theme }),
        }),
      );
      page.appendChild(h(`<div class="set-row"><span>${icon("language", 18)}${esc(t("language"))}</span></div>`)).appendChild(
        iconSelect({
          value: language(),
          options: [
            { value: "ko", label: "한국어", icon: "flagKo" },
            { value: "en", label: "English", icon: "flagEn" },
            { value: "ja", label: "日本語", icon: "flagJa" },
          ],
          onChange: (lang) => save({ language: lang }).then(() => ctx.onLanguage?.()),
        }),
      );
      page.appendChild(toggle({ checked: s.ringtone, label: t("ringtone"), iconName: "bell", onChange: (ringtone) => save({ ringtone }) }));
      // Ringtone style with a preview button, and its volume.
      const preview = () => startTone("ring", { style: S().settings.ringStyle, volume: S().settings.ringVolume, once: true });
      const styleRow = page.appendChild(h(`<div class="set-row"><span>${icon("ring", 18)}${esc(t("ringStyle"))}</span><span class="set-pair"></span></div>`));
      const pair = $(".set-pair", styleRow);
      pair.appendChild(
        iconSelect({
          value: s.ringStyle,
          options: RING_STYLES.map((x) => ({ value: x, label: t(`ring_${x}`), icon: "ring" })),
          onChange: (ringStyle) => save({ ringStyle }, true).then(preview),
        }),
      );
      const play = pair.appendChild(h(`<button class="btn small" title="${esc(t("preview"))}">${icon("speaker", 16)}<span>${esc(t("preview"))}</span></button>`));
      play.onclick = preview;
      page.appendChild(h(`<div class="set-row"><span>${icon("volume", 18)}${esc(t("ringVolume"))}</span></div>`)).appendChild(
        stepper({ value: s.ringVolume, min: 0, max: 100, step: 10, unit: "%", onChange: (ringVolume) => save({ ringVolume }, true).then(preview) }),
      );
      page.appendChild(h(`<div class="set-row"><span>${icon("history", 18)}${esc(t("ringSeconds"))}</span></div>`)).appendChild(
        stepper({ value: s.ringSeconds, min: 10, max: 120, step: 5, unit: t("seconds"), onChange: (ringSeconds) => save({ ringSeconds }) }),
      );
      page.appendChild(toggle({ checked: s.dnd, label: t("dnd"), iconName: "bellOff", onChange: (dnd) => save({ dnd }) }));
      // Off by default: when on, every call is recorded once it connects (the call screen can still stop it).
      page.appendChild(toggle({ checked: s.autoRecord === true, label: t("autoRecord"), iconName: "record", onChange: (autoRecord) => save({ autoRecord }) }));
      if (host.isDesktop) {
        page.appendChild(
          toggle({
            checked: s.autostart,
            label: t("autostart"),
            iconName: "power",
            onChange: async (on) => {
              try {
                const enabled = await host.setAutostart(on);
                await save({ autostart: enabled });
              } catch (e) {
                ctx.toast(String(e), "error");
              }
            },
          }),
        );
      }
    },
    network: (page) => {
      const { settings, listen, addresses } = S();
      page.appendChild(h(`<div class="set-row"><span>${icon("network", 18)}${esc(t("peerPort"))}</span></div>`)).appendChild(
        stepper({ value: settings.peerPort, min: 1024, max: 65535, width: 84, onChange: (peerPort) => validPort(peerPort) && save({ peerPort }) }),
      );
      if (!listen.ok) page.appendChild(h(`<p class="note error">${icon("close", 14)}${esc(t("portBusy", { port: listen.port, error: listen.error }))}</p>`));
      page.appendChild(toggle({ checked: settings.lanOnly, label: t("lanOnly"), iconName: "lock", onChange: (lanOnly) => save({ lanOnly }) }));
      page.appendChild(h(`<p class="note">${icon("info", 14)}${esc(t("lanOnlyHint"))}</p>`));
      page.appendChild(
        h(`<div class="set-block"><span>${icon("monitor", 18)}${esc(t("myAddresses"))}</span>
          <ul>${(addresses.length ? addresses : ["127.0.0.1"]).map((a) => `<li>${icon("network", 14)}${copyable(`${a}:${listen.port}`)}</li>`).join("")}</ul></div>`),
      );
      page.appendChild(h(`<p class="note">${icon("lock", 14)}${esc(t("protocolNote"))}</p>`));
    },
    devices: async (page) => {
      const mine = shown;
      const devices = await listDevices();
      if (mine !== shown) return; // another tab was picked meanwhile
      const settings = S().settings;
      const pick = (kind, key, iconName, label) => {
        const list = devices.filter((x) => x.kind === kind && x.deviceId && x.deviceId !== "default");
        const options = [{ value: "", label: t("deviceDefault"), icon: iconName }, ...list.map((x, i) => ({ value: x.deviceId, label: x.label || `${label} ${i + 1}`, icon: iconName }))];
        page.appendChild(h(`<div class="set-row" data-device="${key}"><span>${icon(iconName, 18)}${esc(label)}</span></div>`)).appendChild(
          iconSelect({
            value: options.some((o) => o.value === settings[key]) ? settings[key] || "" : "",
            options,
            cls: "wide",
            onChange: async (v) => {
              await save({ [key]: v }, true);
              // A running test switches to the chosen camera or microphone right away.
              if (testStream && key !== "speaker") {
                stopTest();
                start();
              }
            },
          }),
        );
      };
      pick("videoinput", "camera", "camera", t("camera"));
      pick("audioinput", "microphone", "mic", t("microphone"));
      pick("audiooutput", "speaker", "speaker", t("speakerDevice"));
      // Camera resolution and microphone sensitivity; the test below uses both, as a call does.
      page.appendChild(h(`<div class="set-row"><span>${icon("video", 18)}${esc(t("cameraResolution"))}</span></div>`)).appendChild(
        iconSelect({
          value: settings.cameraResolution || "720p",
          cls: "res",
          options: Object.entries(RESOLUTIONS).map(([v, [w, hh]]) => ({ value: v, label: `${v} (${w}×${hh})`, icon: "video" })),
          onChange: async (cameraResolution) => {
            await save({ cameraResolution }, true);
            if (testStream) {
              stopTest();
              start();
            }
          },
        }),
      );
      page.appendChild(h(`<div class="set-row mic-gain"><span>${icon("mic", 18)}${esc(t("micGain"))}</span></div>`)).appendChild(
        stepper({
          value: settings.micLevel ?? 50,
          min: 0,
          max: 100,
          step: 5,
          slider: true,
          onChange: (micLevel) => {
            testMixer?.setGain(micLevel);
            save({ micLevel }, true);
          },
        }),
      );
      const test = h(`<div class="device-test"><video autoplay muted playsinline></video><div class="meter"><i></i></div>
          <span class="test-size"></span>
          <button class="btn">${icon("video", 16)}<span>${esc(t("deviceTest"))}</span></button></div>`);
      page.appendChild(test);
      const btn = $("button", test);
      const start = async () => {
        const s = S().settings;
        let raw = null;
        try {
          raw = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(s), video: videoConstraints(s) });
        } catch {
          raw = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(s) }).catch(() => null);
        }
        if (!raw) return ctx.toast(t("noMedia"), "warn");
        if (mine !== shown) return raw.getTracks().forEach((tr) => tr.stop());
        testMixer = withMicGain(raw, s.micLevel ?? 50);
        testStream = testMixer.stream;
        const video = $("video", test);
        video.srcObject = testStream;
        video.onresize = () => ($(".test-size", test).textContent = video.videoWidth ? `${video.videoWidth} × ${video.videoHeight}` : "");
        btn.innerHTML = `${icon("videoOff", 16)}<span>${esc(t("deviceStop"))}</span>`;
        const track = testStream.getAudioTracks()[0];
        if (track) {
          const ac = new AudioContext();
          const analyser = ac.createAnalyser();
          ac.createMediaStreamSource(new MediaStream([track])).connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          const stream = testStream;
          const tick = () => {
            if (testStream !== stream) return ac.close();
            analyser.getByteTimeDomainData(data);
            const peak = data.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 128;
            $(".meter i", test).style.width = `${Math.min(100, peak * 140)}%`;
            requestAnimationFrame(tick);
          };
          tick();
        }
      };
      btn.onclick = () => {
        if (testStream) {
          stopTest();
          $("video", test).srcObject = null;
          $(".test-size", test).textContent = "";
          $(".meter i", test).style.width = "0";
          btn.innerHTML = `${icon("video", 16)}<span>${esc(t("deviceTest"))}</span>`;
          return;
        }
        start();
      };
    },
    about: (page) => {
      const { version, build, mode, addresses, listen, settings } = S();
      // Build: local date and time, the commit ("+" = with uncommitted changes), debug/release and the target.
      const built = build?.time ? new Date(build.time * 1000).toLocaleString(language(), { dateStyle: "medium", timeStyle: "short" }) : "";
      const kind = [build?.profile, build?.target].filter(Boolean).join(" · ");
      const address = `${addresses[0] ?? "127.0.0.1"}:${listen.port || settings.peerPort}`;
      page.appendChild(
        // The icon on the left; name, version and what it is to its right; the details below, label | value.
        h(`<div class="about">
          <div class="about-head"><img src="/favicon.png" alt="">
            <div class="about-title"><h3>${esc(t("appName"))}</h3>
              <span class="about-version">${esc(t("version"))} ${esc(version)}</span>
              <p>${esc(t("welcomeTitle"))}</p></div></div>
          <dl>
          ${built ? `<dt>${icon("history", 16)}${esc(t("buildDate"))}</dt><dd class="build-date">${esc(built)}</dd>` : ""}
          ${build?.commit ? `<dt>${icon("card", 16)}${esc(t("buildCommit"))}</dt><dd class="build-commit mono">${esc(build.commit)}</dd>` : ""}
          ${kind ? `<dt>${icon("sliders", 16)}${esc(t("buildKind"))}</dt><dd class="build-kind mono">${esc(kind)}</dd>` : ""}
          <dt>${icon("monitor", 16)}${esc(t("mode"))}</dt><dd>${esc(t(mode === "desktop" ? "modeDesktop" : "modeWeb"))}</dd>
          <dt>${icon("network", 16)}${esc(t("myAddress"))}</dt><dd>${copyable(address, "span")}</dd></dl>
          <p class="note">${icon("lock", 14)}${esc(t("protocolNote"))}</p></div>`),
      );
    },
  };
  const show = (id) => {
    if (!pages[id]) id = "general";
    stopTest();
    shown += 1;
    current = id;
    el.querySelectorAll(".stab").forEach((b) => b.classList.toggle("on", b.dataset.tab === id));
    const page = $(".settings-page", el);
    page.innerHTML = "";
    page.dataset.tab = id;
    return pages[id](page);
  };
  el.querySelectorAll(".stab").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  // A camera or microphone plugged in or out shows up in the lists (unless a test is running).
  const onDeviceChange = () => current === "devices" && !testStream && show("devices");
  navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);
  show(startTab);
  return {
    el,
    show,
    get tab() {
      return current;
    },
    stop() {
      stopTest();
      shown += 1;
      navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
    },
  };
}
