// New document templates: page sizes for print, screens, icons, social media and the like.
// [id, icon, width, height, unit, ko name, en name, ko tip, en tip]
export const TEMPLATES = [
  ['blank', 'fileNew', 800, 600, 'px', '빈 도화지', 'Blank canvas', '800 × 600 px', '800 × 600 px'],
  ['a4', 'pageA4', 210, 297, 'mm', 'A4 세로', 'A4 portrait', '210 × 297 mm 인쇄용', '210 × 297 mm for print'],
  ['a4l', 'pageLandscape', 297, 210, 'mm', 'A4 가로', 'A4 landscape', '297 × 210 mm 인쇄용', '297 × 210 mm for print'],
  ['a3', 'pageA4', 297, 420, 'mm', 'A3 세로', 'A3 portrait', '297 × 420 mm 포스터', '297 × 420 mm poster'],
  ['letter', 'pageA4', 8.5, 11, 'in', 'US Letter', 'US Letter', '8.5 × 11 in', '8.5 × 11 in'],
  ['hd', 'screen', 1920, 1080, 'px', 'Full HD 화면', 'Full HD screen', '1920 × 1080 px 배경·발표', '1920 × 1080 px wallpaper, slides'],
  ['slide', 'presentation', 1280, 720, 'px', '발표 슬라이드 16:9', 'Slide 16:9', '1280 × 720 px', '1280 × 720 px'],
  ['icon16', 'iconGrid', 16, 16, 'px', '아이콘 16', 'Icon 16', '16 × 16 px 파비콘', '16 × 16 px favicon'],
  ['icon24', 'iconGrid', 24, 24, 'px', '아이콘 24', 'Icon 24', '24 × 24 px UI 아이콘', '24 × 24 px UI icon'],
  ['icon48', 'iconGrid', 48, 48, 'px', '아이콘 48', 'Icon 48', '48 × 48 px', '48 × 48 px'],
  ['icon512', 'appIcon', 512, 512, 'px', '앱 아이콘 512', 'App icon 512', '512 × 512 px', '512 × 512 px'],
  ['instagram', 'socialSquare', 1080, 1080, 'px', 'SNS 정사각형', 'Social square', '1080 × 1080 px 게시물', '1080 × 1080 px post'],
  ['story', 'phone', 1080, 1920, 'px', 'SNS 스토리', 'Social story', '1080 × 1920 px 세로', '1080 × 1920 px portrait'],
  ['banner', 'banner', 1500, 500, 'px', '배너 3:1', 'Banner 3:1', '1500 × 500 px 머리 그림', '1500 × 500 px header'],
  ['card', 'businessCard', 90, 50, 'mm', '명함', 'Business card', '90 × 50 mm', '90 × 50 mm'],
  ['poster', 'poster', 600, 900, 'px', '포스터 2:3', 'Poster 2:3', '600 × 900 px', '600 × 900 px'],
  ['postcard', 'pageLandscape', 148, 100, 'mm', '엽서', 'Postcard', '148 × 100 mm 인쇄용', '148 × 100 mm for print'],
  ['portrait45', 'phone', 1080, 1350, 'px', 'SNS 세로 4:5', 'Social portrait 4:5', '1080 × 1350 px 게시물', '1080 × 1350 px post'],
  ['uhd', 'screen', 3840, 2160, 'px', '4K UHD 화면', '4K UHD screen', '3840 × 2160 px', '3840 × 2160 px'],
  ['mobile', 'phone', 390, 844, 'px', '휴대폰 화면', 'Phone screen', '390 × 844 px 앱 화면 설계', '390 × 844 px app mock-up'],
].map(([id, icon, width, height, unit, ko, en, koTip, enTip]) => ({ id, icon, width, height, unit, ko: [ko, koTip], en: [en, enTip] }));

export const templateById = (id) => TEMPLATES.find((t) => t.id === id) ?? null;
