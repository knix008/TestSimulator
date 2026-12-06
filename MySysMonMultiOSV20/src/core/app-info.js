export const APP_INFO = {
  name: "MySysMon",
  version: "2.0.0",
  author: "SHKWON(knix008@naver.com)",
  buildNumber: "20261206.1",
  buildDate: "2026-12-06",
  appId: "com.shkwon.mysysmon",
  userDataFolder: "MySysMon",
};

export const WINDOW_TITLE = "MySysMon V2.0";

export function titleText() {
  return `${APP_INFO.name} ${APP_INFO.version}`;
}
