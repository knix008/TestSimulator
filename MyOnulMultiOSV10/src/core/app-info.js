export const APP_INFO = {
  name: "MyOnul",
  version: "1.0.0",
  author: "SHKWON(knix008@naver.com)",
  buildNumber: "20261223.1",
  buildDate: "2026-12-23",
  appId: "com.shkwon.myonul",
  userDataFolder: "MyOnul",
};

export const WINDOW_TITLE = "MyOnul V1.0.0";

export function titleText() {
  return `${APP_INFO.name} ${APP_INFO.version}`;
}
