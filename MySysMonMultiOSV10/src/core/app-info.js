export const APP_INFO = {
  name: "MySysMon",
  version: "1.0.0",
  author: "SHKWON(knix008@naver.com)",
  buildNumber: "20261205.1",
  buildDate: "2026-12-05",
  appId: "com.shkwon.mysysmon",
  userDataFolder: "MySysMon",
};

export const WINDOW_TITLE = "MySysMon V1.0";

export function titleText() {
  return `${APP_INFO.name} ${APP_INFO.version}`;
}
