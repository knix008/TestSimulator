// The icons a diagram can hold: 240 pictures in fifteen groups of 16 (24×24 stroke drawings),
// plus the user's own (below). A project stores only the icon's
// id, never drawing code, so a file from somebody else cannot put markup in the page.
const group = (id, ko, en, color, icons) => ({ id, ko, en, color, icons: icons.map(([iconId, iconKo, iconEn, body]) => ({ id: iconId, ko: iconKo, en: iconEn, body, color })) });

export const ICON_GROUPS = [
  group('people', '사람', 'People', '#2563eb', [
    ['person', '사람', 'Person', '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>'],
    ['group', '그룹', 'Group', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.6c2.1.8 3.5 2.7 3.5 5.4"/>'],
    ['customer', '고객', 'Customer', '<circle cx="12" cy="7" r="3.5"/><path d="M5 21v-3c0-3 3-5 7-5s7 2 7 5v3z"/><path d="M12 15.5l1 1.8 2 .3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2-1.5-1.4 2-.3z"/>'],
    ['admin', '관리자', 'Administrator', '<circle cx="10" cy="8" r="3.5"/><path d="M3 20c0-3.6 3-6 7-6 1.2 0 2.300.2 3.300.6"/><circle cx="18" cy="17" r="2"/><path d="M18 13v2M18 19v2M14 17h2M20 17h2"/>'],
    ['developer', '개발자', 'Developer', '<circle cx="12" cy="6.500" r="3.500"/><path d="M6 21v-2c0-3 2.700-5 6-5s6 2 6 5v2"/><path d="M10 17l-1.500 1.500L10 20M14 17l1.500 1.500L14 20"/>'],
    ['doctor', '의사', 'Doctor', '<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4 3.500-7 8-7s8 3 8 7"/><path d="M12 16.500v3.500M10.200 18.200h3.600"/>'],
    ['student', '학생', 'Student', '<path d="M2.500 9L12 4.500 21.500 9 12 13.500z"/><path d="M6.500 11.500V16c0 1.800 2.500 3.500 5.500 3.500s5.500-1.700 5.500-3.500v-4.500M21.500 9v6"/>'],
    ['team', '팀', 'Team', '<circle cx="12" cy="6" r="3"/><circle cx="5" cy="10" r="2.300"/><circle cx="19" cy="10" r="2.300"/><path d="M7 21v-2.500c0-2.800 2.200-4.500 5-4.500s5 1.700 5 4.500V21M1.500 19c0-2.500 1.500-4 3.500-4M22.500 19c0-2.500-1.500-4-3.500-4"/>'],
    ['handshake', '협력', 'Partnership', '<path d="M2 8l5-2 5 2 5-2 5 2v7l-4 2-2-1-3 3-2-1-2 1-3-3-4-1z"/><path d="M12 8l-3 3c-1 1 .5 2.500 1.500 1.500L13 10l5 5"/>'],
    ['speaker', '발표자', 'Presenter', '<circle cx="7" cy="7" r="3"/><path d="M2 21v-3c0-3 2-5 5-5 2 0 3 1 4 2l3-1"/><rect x="13" y="3" width="9" height="7" rx="1"/><path d="M17.500 10v3"/>'],
    ['userPlus', '사용자 추가', 'Add User', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M19 8v6M16 11h6"/>'],
    ['userCheck', '확인된 사용자', 'Verified User', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M15.5 11l2 2 4-4"/>'],
    ['idCard', '신분증', 'ID Card', '<rect x="2.5" y="5" width="19" height="14" rx="2"/><circle cx="8.5" cy="11" r="2.2"/><path d="M5 16.5c.6-1.6 1.9-2.5 3.5-2.5s2.9.9 3.5 2.5M14.5 10h4.5M14.5 13.5h3"/>'],
    ['baby', '아기', 'Baby', '<circle cx="12" cy="9" r="5.5"/><path d="M10 8.5h.01M14 8.5h.01M10.5 11.2c.9.7 2.1.7 3 0M12 3.5c1 0 1.5.8 1 1.5M7 21c.5-2.8 2.5-4.5 5-4.5s4.5 1.7 5 4.5"/>'],
    ['worker', '작업자', 'Worker', '<circle cx="12" cy="10" r="3.5"/><path d="M6.5 8.5a5.5 5.5 0 0 1 11 0M5.5 8.5h13M12 3v2M5 21c0-3.6 3-6 7-6s7 2.4 7 6"/>'],
    ['support', '상담원', 'Support Agent', '<circle cx="12" cy="9" r="4"/><path d="M6.5 10V9a5.5 5.5 0 0 1 11 0v1M6.5 10v2.5h1.5V9.5M17.5 10v2.5H16M16 12.5c0 1.5-1.2 2.5-3 2.5M4.5 21c.4-3 3.4-5 7.5-5s7.1 2 7.5 5"/>'],
  ]),
  group('devices', '장치', 'Devices', '#0891b2', [
    ['desktop', '데스크톱', 'Desktop', '<rect x="3" y="4" width="18" height="12" rx="1.500"/><path d="M9 20h6M12 16v4"/>'],
    ['laptop', '노트북', 'Laptop', '<rect x="5" y="5" width="14" height="10" rx="1.500"/><path d="M2.500 19h19l-2.500-4H5z"/>'],
    ['phone', '휴대폰', 'Phone', '<rect x="7" y="2.500" width="10" height="19" rx="2"/><path d="M11 18.500h2"/>'],
    ['tablet', '태블릿', 'Tablet', '<rect x="4.500" y="3" width="15" height="18" rx="2"/><path d="M11 18h2"/>'],
    ['server', '서버', 'Server', '<rect x="4" y="3.500" width="16" height="7" rx="1.500"/><rect x="4" y="13.500" width="16" height="7" rx="1.500"/><path d="M7.500 7h.01M7.500 17h.01M11 7h6M11 17h6"/>'],
    ['printer', '프린터', 'Printer', '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>'],
    ['camera', '카메라', 'Camera', '<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.500" r="3.500"/>'],
    ['sensor', '센서', 'Sensor', '<circle cx="12" cy="12" r="2.500"/><path d="M7.500 7.500a6.400 6.400 0 0 0 0 9M16.500 7.500a6.400 6.400 0 0 1 0 9M4.500 4.500a10.600 10.600 0 0 0 0 15M19.500 4.500a10.600 10.600 0 0 1 0 15"/>'],
    ['robot', '로봇', 'Robot', '<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 8V4M2.500 12v3M21.500 12v3"/><circle cx="12" cy="3.500" r="1"/><path d="M9 12.500h.01M15 12.500h.01M9 16h6"/>'],
    ['chip', '칩', 'Chip', '<rect x="6" y="6" width="12" height="12" rx="1.500"/><rect x="9.500" y="9.500" width="5" height="5"/><path d="M9 2.500V6M15 2.500V6M9 18v3.500M15 18v3.500M2.500 9H6M2.500 15H6M18 9h3.500M18 15h3.500"/>'],
    ['watch', '스마트워치', 'Smartwatch', '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/><path d="M9 6.5L9.5 2.5h5L15 6.5M9 17.5l.5 4h5l.5-4M12 10v2.5l1.5 1"/>'],
    ['keyboard', '키보드', 'Keyboard', '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M18 13.5h.01M8.5 14.5h7"/>'],
    ['mouse', '마우스', 'Mouse', '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 3v6.5M6.5 9.5h11"/>'],
    ['hardDrive', '하드 디스크', 'Hard Drive', '<rect x="3" y="12" width="18" height="7.5" rx="2"/><path d="M3 12l3-7.5h12L21 12M7 16h.01M10.5 16h.01"/>'],
    ['usb', 'USB', 'USB Drive', '<rect x="7" y="9" width="10" height="12.5" rx="1.5"/><path d="M8.5 9V3h7v6M10.5 5.5h.01M13.5 5.5h.01"/>'],
    ['smartSpeaker', '스마트 스피커', 'Smart Speaker', '<rect x="6" y="3" width="12" height="18" rx="4"/><circle cx="12" cy="13.5" r="3.5"/><path d="M10 6.5h4"/>'],
  ]),
  group('network', '네트워크·클라우드', 'Network & Cloud', '#4f46e5', [
    ['cloud', '클라우드', 'Cloud', '<path d="M7 19a4.500 4.500 0 0 1-.6-9A6 6 0 0 1 18 9.500 4.800 4.800 0 0 1 17.500 19z"/>'],
    ['cloudUp', '클라우드 업로드', 'Cloud Upload', '<path d="M7 18a4.500 4.500 0 0 1-.6-9A6 6 0 0 1 18 8.500 4.800 4.800 0 0 1 17.500 18"/><path d="M12 21v-8M9 15.500l3-3 3 3"/>'],
    ['globe', '인터넷', 'Internet', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'],
    ['wifi', '와이파이', 'Wi-Fi', '<path d="M2.500 9a14 14 0 0 1 19 0M6 12.800a9 9 0 0 1 12 0M9.300 16.300a4.200 4.200 0 0 1 5.400 0"/><path d="M12 20h.01"/>'],
    ['router', '라우터', 'Router', '<rect x="3" y="13" width="18" height="7" rx="1.500"/><path d="M7 16.500h.01M11 16.500h.01M8 13L5 5M16 13l3-8"/>'],
    ['switchBox', '스위치', 'Switch', '<rect x="2.500" y="8" width="19" height="8" rx="1.500"/><path d="M6 12h.01M9.500 12h.01M13 12h.01M16.500 12h.01M6 8V5M12 8V5M18 8V5M6 16v3M12 16v3M18 16v3"/>'],
    ['firewall', '방화벽', 'Firewall', '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9.300h18M3 14.700h18M9 4v5.300M15 4v5.300M6 9.300v5.400M12 9.300v5.400M18 9.300v5.400M9 14.700V20M15 14.700V20"/>'],
    ['api', 'API', 'API', '<path d="M9 7L4 12l5 5M15 7l5 5-5 5"/><circle cx="12" cy="12" r="1.500"/>'],
    ['nodes', '노드 연결', 'Connected Nodes', '<circle cx="12" cy="5" r="2.500"/><circle cx="5" cy="18" r="2.500"/><circle cx="19" cy="18" r="2.500"/><path d="M10.800 7.200l-4.600 8.600M13.200 7.200l4.600 8.600M7.500 18h9"/>'],
    ['signal', '신호', 'Signal', '<path d="M4 20v-3M9 20v-7M14 20V9M19 20V4"/>'],
    ['cloudDown', '클라우드 다운로드', 'Cloud Download', '<path d="M7 17a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 7.5 4.8 4.8 0 0 1 17.5 17"/><path d="M12 11v9.5M9 17.5l3 3 3-3"/>'],
    ['satellite', '위성', 'Satellite', '<path d="M9 9l6 6M7 11l4-4 6 6-4 4z"/><path d="M5 5l4 4M3 7l4-4 4 4-4 4zM15 15l4 4M17 13l4 4-4 4-4-4zM19.5 4.5a3 3 0 0 1 0 4.2"/>'],
    ['ethernet', '이더넷', 'Ethernet Port', '<path d="M4 6h16v10h-4v3H8v-3H4z"/><path d="M8 9.5v2.5M10.7 9.5v2.5M13.3 9.5v2.5M16 9.5v2.5"/>'],
    ['loadBalancer', '부하 분산', 'Load Balancer', '<rect x="9" y="2.5" width="6" height="5" rx="1"/><rect x="2.5" y="16.5" width="5" height="5" rx="1"/><rect x="9.5" y="16.5" width="5" height="5" rx="1"/><rect x="16.5" y="16.5" width="5" height="5" rx="1"/><path d="M12 7.5v9M12 12H5v4.5M12 12h7v4.5"/>'],
    ['vpn', 'VPN', 'VPN', '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.2-7.5 9.5-4.3-1.3-7.5-5-7.5-9.5V6z"/><rect x="9" y="11" width="6" height="5" rx="1"/><path d="M10 11V9.5a2 2 0 0 1 4 0V11"/>'],
    ['bluetooth', '블루투스', 'Bluetooth', '<path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9"/>'],
  ]),
  group('data', '데이터·파일', 'Data & Files', '#16a34a', [
    ['database', '데이터베이스', 'Database', '<ellipse cx="12" cy="5.500" rx="8" ry="3"/><path d="M4 5.500v13c0 1.700 3.600 3 8 3s8-1.300 8-3v-13M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3"/>'],
    ['file', '파일', 'File', '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>'],
    ['fileText', '문서', 'Document', '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/>'],
    ['folder', '폴더', 'Folder', '<path d="M3 7h6l2 2h10v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>'],
    ['chartBar', '막대 차트', 'Bar Chart', '<path d="M3 21h18"/><rect x="5" y="11" width="3.500" height="10"/><rect x="10.500" y="6" width="3.500" height="15"/><rect x="16" y="14" width="3.500" height="7"/>'],
    ['chartPie', '원 차트', 'Pie Chart', '<path d="M11 3a9 9 0 1 0 9.900 9.900H11z"/><path d="M15 3.300A9 9 0 0 1 20.700 9H15z"/>'],
    ['chartLine', '선 차트', 'Line Chart', '<path d="M3 3v18h18"/><path d="M7 15l4-5 4 3 5-7"/>'],
    ['table', '표', 'Table', '<rect x="3" y="4" width="18" height="16" rx="1.500"/><path d="M3 9.500h18M3 15h18M9 4v16"/>'],
    ['archive', '보관', 'Archive', '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>'],
    ['code', '코드', 'Code', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9.500 9.500L7 12l2.500 2.500M14.500 9.500L17 12l-2.500 2.500M12.800 8.500l-1.600 7"/>'],
    ['fileCode', '코드 파일', 'Code File', '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M10 12l-2 2 2 2M14 12l2 2-2 2"/>'],
    ['fileImage', '그림 파일', 'Image File', '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M5 18l4-4 3 3 2-2 5 5"/><circle cx="9.5" cy="10.5" r="1.3"/>'],
    ['fileZip', '압축 파일', 'Zip File', '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M10 3v2M10 7h.01M10 9v2M10 13h.01"/><rect x="8.5" y="14.5" width="3" height="3.5" rx=".8"/>'],
    ['chartArea', '영역 차트', 'Area Chart', '<path d="M3 3v18h18"/><path d="M6 17l4-6 4 3 5-7v10z"/>'],
    ['chartScatter', '산점도', 'Scatter Chart', '<path d="M3 3v18h18"/><path d="M8 15h.01M11 11h.01M14 13h.01M16 7h.01M19 9h.01M9 8h.01"/>'],
    ['dataStack', '데이터 저장소', 'Data Store', '<path d="M4 6l8-3 8 3-8 3zM4 11l8 3 8-3M4 16l8 3 8-3M4 6v10M20 6v10"/>'],
  ]),
  group('security', '보안', 'Security', '#dc2626', [
    ['lock', '자물쇠', 'Lock', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4M12 15v2"/>'],
    ['unlock', '잠금 해제', 'Unlocked', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.500-2M12 15v2"/>'],
    ['key', '열쇠', 'Key', '<circle cx="8" cy="15" r="5"/><path d="M11.500 11.500L21 2M17 6l3 3M14 9l2 2"/>'],
    ['shield', '방패', 'Shield', '<path d="M12 2.500l8 3v6c0 5-3.400 8.500-8 10-4.600-1.500-8-5-8-10v-6z"/>'],
    ['shieldCheck', '보호됨', 'Protected', '<path d="M12 2.500l8 3v6c0 5-3.400 8.500-8 10-4.600-1.500-8-5-8-10v-6z"/><path d="M8.500 12l2.500 2.500 4.500-5"/>'],
    ['eye', '보기', 'Visible', '<path d="M2 12s3.600-7 10-7 10 7 10 7-3.600 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'],
    ['eyeOff', '숨김', 'Hidden', '<path d="M4 4l16 16M9.900 5.300A9.800 9.800 0 0 1 12 5c6.400 0 10 7 10 7a17 17 0 0 1-3.300 4M6.300 6.800C3.600 8.500 2 12 2 12s3.600 7 10 7c1.700 0 3.200-.5 4.500-1.200"/>'],
    ['fingerprint', '지문', 'Fingerprint', '<path d="M6 10a6 6 0 0 1 12 0v3M6 14c0 2.500-.5 4-1.500 5.500M9.500 10.500a2.500 2.500 0 0 1 5 0c0 4-.5 7-2 10M12 10.500c0 4-.5 7-2.500 10M18 16.500c0 1-.2 2-.5 3"/>'],
    ['bug', '버그', 'Bug', '<rect x="7" y="8" width="10" height="13" rx="5"/><path d="M9 8a3 3 0 0 1 6 0M3 13h4M17 13h4M4 7l3.500 3M20 7l-3.500 3M4 20l3.500-3M20 20l-3.500-3"/>'],
    ['alertShield', '위협', 'Threat', '<path d="M12 2.500l8 3v6c0 5-3.400 8.500-8 10-4.600-1.500-8-5-8-10v-6z"/><path d="M12 8v5M12 16.500h.01"/>'],
    ['keyhole', '열쇠 구멍', 'Keyhole', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="2.5"/><path d="M11 12.3L10 17h4l-1-4.7"/>'],
    ['faceScan', '얼굴 인식', 'Face Scan', '<path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M9 10h.01M15 10h.01M9.5 15c1.400 1 3.600 1 5 0"/>'],
    ['userShield', '보호된 사용자', 'Protected User', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6 1 0 1.900.2 2.700.5M17.5 11.5l3.5 1.300v2.700c0 2.300-1.500 4-3.500 4.500-2-.5-3.500-2.200-3.500-4.500v-2.700z"/>'],
    ['password', '비밀번호', 'Password', '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M7 12h.01M10.5 12h.01M14 12h.01M17 14h2"/>'],
    ['cloudLock', '보안 클라우드', 'Secure Cloud', '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.5 4.8 4.8 0 0 1 19.5 17"/><rect x="9" y="14" width="6" height="5.5" rx="1"/><path d="M10 14v-1.5a2 2 0 0 1 4 0V14"/>'],
    ['virus', '바이러스', 'Virus', '<circle cx="12" cy="12" r="5.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.3 5.3l2.800 2.800M15.900 15.900l2.800 2.800M5.300 18.700l2.800-2.800M15.900 8.100l2.800-2.800M10.500 10.500h.01M13.500 13h.01"/>'],
  ]),
  group('communication', '소통', 'Communication', '#db2777', [
    ['mail', '메일', 'E-mail', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'],
    ['chat', '대화', 'Chat', '<path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4v-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 9h8M8 13h5"/>'],
    ['bell', '알림', 'Notification', '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2.500H4z"/><path d="M10 21h4"/>'],
    ['call', '전화', 'Call', '<path d="M5 3h4l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2C10.700 21 3 13.300 3 5a2 2 0 0 1 2-2z"/>'],
    ['megaphone', '공지', 'Announcement', '<path d="M3 10v4l13 5V5z"/><path d="M16 9a3 3 0 0 1 0 6M7 15.500l1.500 5h3L10 16.700"/>'],
    ['video', '영상 통화', 'Video Call', '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10.500L21 7v10l-5-3.500"/>'],
    ['share', '공유', 'Share', '<circle cx="18" cy="5" r="2.500"/><circle cx="6" cy="12" r="2.500"/><circle cx="18" cy="19" r="2.500"/><path d="M8.300 10.800l7.400-4.500M8.300 13.200l7.400 4.500"/>'],
    ['rss', '소식', 'Feed', '<path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14"/><circle cx="6" cy="18" r="1.500"/>'],
    ['thumbUp', '좋아요', 'Like', '<path d="M7 10v11H3V10zM7 10l4-7a2.500 2.500 0 0 1 3 2.500V9h6a1.500 1.500 0 0 1 1.500 1.800l-1.700 8.500A2 2 0 0 1 17.800 21H7"/>'],
    ['qr', 'QR 코드', 'QR Code', '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14h1M14 20h1M18 18v3h3v-3"/>'],
    ['inbox', '받은 편지함', 'Inbox', '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>'],
    ['send', '보내기', 'Send', '<path d="M21.5 2.5L2.5 10l7.500 3.500L13.500 21z"/><path d="M21.5 2.5L10 13.500"/>'],
    ['chatDots', '대화 중', 'Typing', '<path d="M4 5h16v11H10l-5 4v-4H4z"/><path d="M8.5 10.500h.01M12 10.500h.01M15.500 10.500h.01"/>'],
    ['at', '앳', 'At Sign', '<circle cx="12" cy="12" r="3.500"/><path d="M15.500 12v1.500a2.500 2.500 0 0 0 5 0V12a8.500 8.500 0 1 0-3.300 6.700"/>'],
    ['voicemail', '음성 메시지', 'Voicemail', '<circle cx="6.500" cy="12" r="4"/><circle cx="17.500" cy="12" r="4"/><path d="M6.500 16h11"/>'],
    ['translate', '번역', 'Translate', '<path d="M3 5h9M7.500 3v2M10 5c-1 4-3.500 7-6.500 8.500M5.500 8c1 2 2.800 3.700 5 4.500M12.500 21l4-9 4 9M14 17.500h5"/>'],
  ]),
  group('business', '업무·금융', 'Business & Finance', '#b86e00', [
    ['briefcase', '서류 가방', 'Briefcase', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8.500 7V5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2M3 12.500h18"/>'],
    ['money', '돈', 'Money', '<rect x="2.500" y="6" width="19" height="12" rx="1.500"/><circle cx="12" cy="12" r="3"/><path d="M6 9.500v5M18 9.500v5"/>'],
    ['coin', '동전', 'Coin', '<circle cx="12" cy="12" r="9"/><path d="M15 8.500c-.8-1-1.900-1.500-3-1.500-2 0-3.500 1-3.500 2.500 0 3.500 7 1.500 7 5 0 1.500-1.500 2.500-3.500 2.500-1.200 0-2.300-.5-3-1.500M12 5v14"/>'],
    ['card', '신용카드', 'Credit Card', '<rect x="2.500" y="5" width="19" height="14" rx="2"/><path d="M2.500 10h19M6 15h4"/>'],
    ['cart', '장바구니', 'Cart', '<path d="M2.500 3.500h3l2.500 12h11l2-8.500H6.500"/><circle cx="9.500" cy="19.500" r="1.700"/><circle cx="17" cy="19.500" r="1.700"/>'],
    ['store', '상점', 'Store', '<path d="M4 10v10h16V10M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M10 20v-5h4v5"/>'],
    ['building', '회사', 'Company', '<rect x="5" y="3" width="14" height="18"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M11 21v-3h2v3"/>'],
    ['calendar', '달력', 'Calendar', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
    ['target', '목표', 'Goal', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.500"/>'],
    ['trendUp', '성장', 'Growth', '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'],
    ['wallet', '지갑', 'Wallet', '<path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11v3"/><path d="M21 11h-4a2 2 0 0 0 0 4h4"/>'],
    ['receipt', '영수증', 'Receipt', '<path d="M5 3h14v18l-2.300-1.500L14.300 21 12 19.500 9.700 21 7.300 19.500 5 21z"/><path d="M8.500 8h7M8.500 11.500h7M8.500 15h4"/>'],
    ['piggyBank', '저금통', 'Piggy Bank', '<path d="M4.500 11a6.500 5.500 0 0 1 11.800-3.200L19.500 7l-.7 3.300c.8.700 1.200 1.400 1.200 2.200H21.500v3h-2l-1.500 2v3h-3v-1.500H10.500V21h-3v-3c-2-1-3-2.800-3-4.500z"/><path d="M15.500 11h.01M9.500 7.500h3.500"/>'],
    ['presentation', '발표 자료', 'Presentation', '<path d="M2.500 3.500h19M4 3.500v11h16v-11M12 14.500V18M8.500 21l3.500-3 3.500 3M8 11l3-3 2 2 3-3"/>'],
    ['scale', '저울', 'Scales', '<path d="M12 3v18M7.500 21h9M5 7h14M12 5.500a1 1 0 1 0 0-.01"/><path d="M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>'],
    ['percent', '퍼센트', 'Percent', '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.500"/><circle cx="17" cy="17" r="2.500"/>'],
  ]),
  group('places', '이동·장소', 'Transport & Places', '#ea580c', [
    ['truck', '트럭', 'Truck', '<rect x="2.500" y="6" width="12" height="11"/><path d="M14.500 10h4l3 3.500V17h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17.500" cy="18" r="2"/>'],
    ['car', '자동차', 'Car', '<path d="M3 16v-3l2.500-6h13L21 13v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3.500 12.500h17"/><circle cx="7.500" cy="17" r="1.800"/><circle cx="16.500" cy="17" r="1.800"/>'],
    ['bus', '버스', 'Bus', '<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 11h16M8 21v-3M16 21v-3M8 14.500h.01M16 14.500h.01"/>'],
    ['plane', '비행기', 'Plane', '<path d="M21.500 3c-1-.8-2.700-.5-3.700.5L14 7.500 5 5.500 3.500 7l7 4-3.500 3.500-2.500-.5L3 15.500l3.500 1.500 1.500 3.500 1.500-1.500-.5-2.500 3.500-3.500 4 7 1.500-1.500-2-9 4-3.800c1-1 1.300-2.700.5-3.700z"/>'],
    ['ship', '배', 'Ship', '<path d="M3 15l2 5h14l2-5-9-3z"/><path d="M6 13.300V8h12v5.300M12 8V3M2 22c2 0 2-1 4-1s2 1 4 1"/>'],
    ['drone', '드론', 'Drone', '<rect x="9" y="9.500" width="6" height="5" rx="1"/><path d="M9 10L5.500 6.500M15 10l3.500-3.500M9 14l-3.500 3.500M15 14l3.500 3.500M3 6.500h5M16 6.500h5M3 17.500h5M16 17.500h5"/>'],
    ['pin', '위치', 'Location', '<path d="M12 22s7-7.300 7-12.500a7 7 0 0 0-14 0C5 14.700 12 22 12 22z"/><circle cx="12" cy="9.500" r="2.500"/>'],
    ['map', '지도', 'Map', '<path d="M3 6l6-2.500 6 2.500 6-2.500v15L15 21l-6-2.500L3 21zM9 3.500v15M15 6v15"/>'],
    ['home', '집', 'Home', '<path d="M3 11.500L12 4l9 7.500"/><path d="M5.500 10v10h13V10M10 20v-6h4v6"/>'],
    ['factory', '공장', 'Factory', '<path d="M3 21V10l6 4v-4l6 4V4h6v17z"/><path d="M7 17.500h2M12 17.500h2M17 17.500h2"/>'],
    ['train', '기차', 'Train', '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10.500h14M8.500 14h.01M15.500 14h.01M8 17l-2.500 4M16 17l2.500 4M9.500 6h5"/>'],
    ['helicopter', '헬리콥터', 'Helicopter', '<path d="M3 4.500h14M10 4.500V8M4 12.500a6 4.500 0 0 0 6 4.500h3.500a3.500 3.500 0 0 0 0-7H10"/><path d="M13.500 12.500l7.500-3.500v3l-7.500 1M7 21h9M10 17v4M14 17v4"/>'],
    ['anchor', '닻', 'Anchor', '<circle cx="12" cy="5" r="2.200"/><path d="M12 7.200V21M7.500 11h9M4 13.500a8 8 0 0 0 16 0M4 13.500l-1.500 1.500M20 13.500l1.500 1.500"/>'],
    ['compass', '나침반', 'Compass', '<circle cx="12" cy="12" r="9"/><path d="M15.500 8.500l-2 5-5 2 2-5z"/>'],
    ['road', '도로', 'Road', '<path d="M8 3L4 21M16 3l4 18M12 4v2.500M12 10v3M12 16.500V20"/>'],
    ['parking', '주차장', 'Parking', '<rect x="3.500" y="3.500" width="17" height="17" rx="3"/><path d="M9.500 17V7.500h3.500a3 3 0 0 1 0 6H9.500"/>'],
  ]),
  group('nature', '자연·과학', 'Nature & Science', '#0d9488', [
    ['sun', '해', 'Sun', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.800 1.800M17.200 17.200L19 19M19 5l-1.800 1.800M6.800 17.200L5 19"/>'],
    ['moon', '달', 'Moon', '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>'],
    ['bolt', '전기', 'Power', '<path d="M13 2.500L5 14h6l-1 7.500L19 10h-6z"/>'],
    ['drop', '물방울', 'Water', '<path d="M12 3s7 7.200 7 11.500a7 7 0 0 1-14 0C5 10.200 12 3 12 3z"/>'],
    ['flame', '불꽃', 'Flame', '<path d="M12 2.500c.5 4 5.500 6 5.500 11.500a5.500 5.500 0 0 1-11 0c0-2.500 1.300-4 2.500-5 .2 1.500 1 2.500 2 3 .5-3.500-.5-6.500 1-9.500z"/>'],
    ['leaf', '잎', 'Leaf', '<path d="M20.500 3.500C11 3.500 4.500 8 4.500 15c0 1.500.5 3 1 4 1 .5 2.500 1 4 1 7 0 11-6.500 11-16.500z"/><path d="M4 21c2-5 6-9 11-11.500"/>'],
    ['tree', '나무', 'Tree', '<path d="M12 2.500L6.500 10H9l-4 6h14l-4-6h2.500z"/><path d="M12 16v5.500"/>'],
    ['flask', '실험', 'Experiment', '<path d="M9.500 3h5M10.500 3v6.500L4.500 19a1.500 1.500 0 0 0 1.300 2.200h12.400a1.500 1.500 0 0 0 1.300-2.200l-6-9.500V3M7.500 15h9"/>'],
    ['atom', '원자', 'Atom', '<circle cx="12" cy="12" r="1.700"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>'],
    ['thermometer', '온도', 'Temperature', '<path d="M14 14.500V5a2 2 0 0 0-4 0v9.500a4 4 0 1 0 4 0z"/><path d="M12 9v8"/>'],
    ['cloudRain', '비', 'Rain', '<path d="M7 15a4.500 4.500 0 0 1-.6-9A6 6 0 0 1 18 5.500 4.800 4.800 0 0 1 17.500 15"/><path d="M8 18l-1 2.500M12 18l-1 2.500M16 18l-1 2.500"/>'],
    ['snowflake', '눈송이', 'Snowflake', '<path d="M12 2.500v19M3.800 7.200l16.400 9.600M3.800 16.800l16.400-9.600M9.500 4l2.500 2 2.500-2M9.500 20l2.500-2 2.500 2"/>'],
    ['wind', '바람', 'Wind', '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7"/>'],
    ['mountain', '산', 'Mountain', '<path d="M2 20l7-12 4 6 3-4 6 10z"/><path d="M7.500 10.500l1.500 1.500 1.500-1.500"/>'],
    ['flower', '꽃', 'Flower', '<circle cx="12" cy="9" r="2.200"/><path d="M12 6.800a2.800 2.800 0 1 1 2.800-1.500 2.800 2.800 0 1 1-.5 5.400 2.800 2.800 0 1 1-4.600 0 2.800 2.800 0 1 1-.5-5.400A2.800 2.800 0 0 1 12 6.800zM12 11.200V21M12 17c-2-2.500-4.500-2.500-5.500-2 1 2 3 3 5.500 2zM12 17c2-2.500 4.500-2.500 5.500-2-1 2-3 3-5.500 2z"/>'],
    ['paw', '발자국', 'Paw Print', '<path d="M8.500 15.500c.8-2.300 2-3.500 3.500-3.500s2.700 1.200 3.500 3.500c.6 1.800-.4 4-3.500 4s-4.100-2.200-3.500-4z"/><ellipse cx="6" cy="11" rx="1.700" ry="2.200"/><ellipse cx="18" cy="11" rx="1.700" ry="2.200"/><ellipse cx="9.500" cy="6.500" rx="1.700" ry="2.300"/><ellipse cx="14.500" cy="6.500" rx="1.700" ry="2.300"/>'],
  ]),
  group('symbols', '상징·상태', 'Symbols & Status', '#9333ea', [
    ['check', '완료', 'Done', '<circle cx="12" cy="12" r="9"/><path d="M8 12.500l2.800 2.800L16 9.500"/>'],
    ['cross', '실패', 'Failed', '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>'],
    ['warning', '경고', 'Warning', '<path d="M12 3.500L2.500 20.500h19z"/><path d="M12 10v5M12 17.800h.01"/>'],
    ['info', '정보', 'Information', '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.500h.01"/>'],
    ['question', '질문', 'Question', '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.300-1 .8-1 1.700M12 17h.01"/>'],
    ['star', '별', 'Star', '<path d="M12 3l2.800 5.800 6.200.9-4.500 4.400 1.100 6.300L12 17.400l-5.600 3 1.100-6.300L3 9.700l6.200-.9z"/>'],
    ['heart', '하트', 'Heart', '<path d="M12 20.500S3 15 3 8.800A4.800 4.800 0 0 1 12 6.500a4.800 4.800 0 0 1 9 2.300c0 6.200-9 11.700-9 11.700z"/>'],
    ['flag', '깃발', 'Flag', '<path d="M5 21V4h13l-3 4.500 3 4.500H5"/>'],
    ['bulb', '아이디어', 'Idea', '<path d="M9 17h6M10 21h4M8.500 14.500a6.500 6.500 0 1 1 7 0c-.7.500-1 1.300-1 2.500h-5c0-1.200-.3-2-1-2.500z"/>'],
    ['gear', '설정', 'Settings', '<circle cx="12" cy="12" r="3.200"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M18.700 5.300l-2.100 2.100M7.400 16.600l-2.100 2.100"/>'],
    ['plusCircle', '더하기', 'Plus', '<circle cx="12" cy="12" r="9"/><path d="M12 7.500v9M7.500 12h9"/>'],
    ['minusCircle', '빼기', 'Minus', '<circle cx="12" cy="12" r="9"/><path d="M7.500 12h9"/>'],
    ['ban', '금지', 'Prohibited', '<circle cx="12" cy="12" r="9"/><path d="M5.600 5.600l12.800 12.800"/>'],
    ['infinity', '무한', 'Infinity', '<path d="M12 12c-2-2.700-3.700-4-5.500-4a4 4 0 0 0 0 8c1.800 0 3.500-1.300 5.500-4s3.700-4 5.500-4a4 4 0 0 1 0 8c-1.800 0-3.500-1.300-5.500-4z"/>'],
    ['recycle', '재활용', 'Recycle', '<path d="M7.500 9.500L10 5.300a2.300 2.300 0 0 1 4 0l1.300 2.200M16.800 11.500l2.400 4.200a2.300 2.300 0 0 1-2 3.400H14.500M9.500 19H6.800a2.300 2.300 0 0 1-2-3.400l1.300-2.300"/><path d="M13.500 5.500l1.800 2.200 2.700-.8M18.500 14.500l.7 1.200M12 21l2.500-1.900L12 17"/>'],
    ['crown', '왕관', 'Crown', '<path d="M3 7l4.500 4L12 4.500 16.500 11 21 7l-2 11H5z"/><path d="M5.500 21h13"/>'],
  ]),
  group('interface', '화면·조작', 'Interface', '#0284c7', [
    ['search', '검색', 'Search', '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500L21 21"/>'],
    ['menu', '메뉴', 'Menu', '<path d="M4 6h16M4 12h16M4 18h16"/>'],
    ['sliders', '조절', 'Adjust', '<circle cx="16" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="15" cy="18" r="2"/><path d="M4 6h10M18 6h2M4 12h3M11 12h9M4 18h9M17 18h3"/>'],
    ['trash', '휴지통', 'Trash', '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>'],
    ['pencil', '편집', 'Edit', '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>'],
    ['download', '내려받기', 'Download', '<path d="M12 3v12M7 10l5 5 5-5M4 19.500h16"/>'],
    ['upload', '올리기', 'Upload', '<path d="M12 15V3M7 8l5-5 5 5M4 19.500h16"/>'],
    ['link', '링크', 'Link', '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>'],
    ['bookmark', '책갈피', 'Bookmark', '<path d="M6 3h12v18l-6-4-6 4z"/>'],
    ['clock', '시계', 'Clock', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>'],
    ['filter', '필터', 'Filter', '<path d="M3 4.500h18l-7 8.500v6l-4 2v-8z"/>'],
    ['refresh', '새로 고침', 'Refresh', '<path d="M20 11a8 8 0 0 0-14.500-4.500L3.500 9M3.500 4v5h5M4 13a8 8 0 0 0 14.500 4.500l2-2.500M20.500 20v-5h-5"/>'],
    ['grid', '격자 보기', 'Grid View', '<rect x="3.500" y="3.500" width="7" height="7" rx="1"/><rect x="13.500" y="3.500" width="7" height="7" rx="1"/><rect x="3.500" y="13.500" width="7" height="7" rx="1"/><rect x="13.500" y="13.500" width="7" height="7" rx="1"/>'],
    ['copy', '복사', 'Copy', '<rect x="8.500" y="8.500" width="12" height="12" rx="2"/><path d="M15.500 8.500V5.500a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>'],
    ['expand', '전체 화면', 'Full Screen', '<path d="M3.500 9V3.500H9M15 3.500h5.500V9M20.500 15v5.500H15M9 20.500H3.500V15"/>'],
    ['logout', '로그아웃', 'Log Out', '<path d="M9.500 20.500H5a1.500 1.500 0 0 1-1.500-1.500V5A1.500 1.500 0 0 1 5 3.500h4.500M16 16.500l4.500-4.500L16 7.500M20.500 12H9"/>'],
  ]),
  group('media', '미디어', 'Media', '#c026d3', [
    ['play', '재생', 'Play', '<circle cx="12" cy="12" r="9"/><path d="M10 8.500v7l6-3.500z"/>'],
    ['music', '음악', 'Music', '<path d="M9 18V5l11-2v13"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="17.500" cy="16" r="2.500"/>'],
    ['photo', '사진', 'Photo', '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.500" cy="10" r="1.700"/><path d="M21 16l-5-5-8 8"/>'],
    ['mic', '마이크', 'Microphone', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>'],
    ['headphones', '헤드폰', 'Headphones', '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.500"/><rect x="17" y="14" width="4" height="7" rx="1.500"/>'],
    ['film', '필름', 'Film', '<rect x="3" y="4" width="18" height="16" rx="1.500"/><path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4"/>'],
    ['volume', '소리', 'Sound', '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12"/>'],
    ['tv', '텔레비전', 'Television', '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M8 2.500l4 3.500 4-3.500"/>'],
    ['radio', '라디오', 'Radio', '<rect x="3" y="8" width="18" height="12" rx="2"/><circle cx="15.500" cy="14" r="3"/><path d="M6 12h4M6 15h4M7 8l10-5"/>'],
    ['gamepad', '게임', 'Game', '<path d="M7 8h10a4 4 0 0 1 4 4l.5 4a2.500 2.500 0 0 1-4.500 1.500L15.500 16h-7L7 17.500A2.500 2.500 0 0 1 2.500 16L3 12a4 4 0 0 1 4-4z"/><path d="M7.500 11v3M6 12.500h3M15.500 12h.01M17.500 13.500h.01"/>'],
    ['pause', '일시 정지', 'Pause', '<circle cx="12" cy="12" r="9"/><path d="M10 8.500v7M14 8.500v7"/>'],
    ['record', '녹화', 'Record', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>'],
    ['playlist', '재생 목록', 'Playlist', '<path d="M3 6h12M3 10.500h12M3 15h7M15.500 14l5 3-5 3z"/>'],
    ['podcast', '팟캐스트', 'Podcast', '<circle cx="12" cy="10" r="2.500"/><path d="M11 13.500h2l-.5 7.500h-1zM7.500 14.500a6.500 6.500 0 1 1 9 0M4.700 17.200a10 10 0 1 1 14.600 0"/>'],
    ['equalizer', '이퀄라이저', 'Equalizer', '<path d="M5 20v-7M5 9V4M12 20v-4M12 12V4M19 20v-9M19 7V4M3 13h4M10 12h4M17 11h4"/>'],
    ['skipForward', '다음 곡', 'Skip Forward', '<path d="M5 5.500l9.500 6.500L5 18.500zM18.500 5.500v13"/>'],
  ]),
  group('tools', '도구·작업', 'Tools & Work', '#57534e', [
    ['hammer', '망치', 'Hammer', '<path d="M14 4l6 6-2 2-2-2-9.500 9.500a1.400 1.400 0 0 1-2-2L14 8l-2-2z"/>'],
    ['wrench', '렌치', 'Wrench', '<path d="M15 3.500a5 5 0 0 0-4.500 7L3.500 17.500a2.100 2.100 0 0 0 3 3l7-7a5 5 0 0 0 7-4.500l-3 3-3-1-1-3z"/>'],
    ['scissors', '가위', 'Scissors', '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.500 7.500L20 18M8.500 16.500L20 6"/>'],
    ['brush', '붓', 'Brush', '<path d="M18.500 3.500l2 2-8 9-2-2z"/><path d="M10.500 12.500c-2 0-3.500 1.500-3.500 3.500 0 1.500-1 2.500-3 3 3 1.500 8 1 8.500-4.500z"/>'],
    ['ruler', '자', 'Ruler', '<path d="M3 16L16 3l5 5L8 21z"/><path d="M7 12l2 2M10 9l2 2M13 6l2 2"/>'],
    ['clipboard', '클립보드', 'Clipboard', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.500h6V4M9 10h6M9 14h6M9 18h4"/>'],
    ['paperclip', '클립', 'Paper Clip', '<path d="M20 11.500l-8 8a5 5 0 0 1-7-7l8.500-8.500a3.300 3.300 0 0 1 4.700 4.700L9.700 17.200a1.700 1.700 0 0 1-2.400-2.400L15 7"/>'],
    ['puzzle', '퍼즐', 'Puzzle', '<path d="M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4v-4a2 2 0 1 0 0-4z"/>'],
    ['package', '상자', 'Package', '<path d="M3 7.500L12 3l9 4.500v9L12 21l-9-4.500z"/><path d="M3 7.500l9 4.500 9-4.500M12 12v9"/>'],
    ['rocket', '로켓', 'Rocket', '<path d="M12 2.500c3 2 5 5.500 5 9.500l-2 4H9l-2-4c0-4 2-7.500 5-9.500z"/><circle cx="12" cy="10" r="2"/><path d="M9 16l-3 3 1-5M15 16l3 3-1-5M10.500 19.500L12 22l1.500-2.500"/>'],
    ['screwdriver', '드라이버', 'Screwdriver', '<path d="M14.500 9.500l-9 9-2 .5.5-2 9-9M13 8l3-3 3 3-3 3zM16 5l1.500-1.500M19 8l1.500-1.500"/>'],
    ['toolbox', '공구함', 'Toolbox', '<rect x="3" y="8" width="18" height="12" rx="1.500"/><path d="M9 8V5.500a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V8M3 13h18M10 12v2.500M14 12v2.500"/>'],
    ['magnet', '자석', 'Magnet', '<path d="M5 4h4.500v8.500a2.500 2.500 0 0 0 5 0V4H19v8.500a7 7 0 0 1-14 0z"/><path d="M5 8h4.500M14.500 8H19"/>'],
    ['flashlight', '손전등', 'Flashlight', '<path d="M7 3h10v3l-2.500 4v11h-5V10L7 6z"/><path d="M7 6h10M12 13v2.500"/>'],
    ['ladder', '사다리', 'Ladder', '<path d="M7 2.500L5 21.500M17 2.500l2 19M6.700 6h10.600M6.300 10h11.400M5.900 14h12.200M5.500 18h13"/>'],
    ['trafficCone', '고깔', 'Traffic Cone', '<path d="M10 4h4l4 15H6z"/><path d="M3.500 19h17M9 9.500h6M7.900 14h8.200"/>'],
  ]),
  group('health', '건강·음식', 'Health & Food', '#e11d48', [
    ['pill', '알약', 'Pill', '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/>'],
    ['heartPulse', '심박', 'Heartbeat', '<path d="M3.500 12h4l2-3 3 6 2-3h6"/><path d="M5 9a4.800 4.800 0 0 1 7-2.500A4.800 4.800 0 0 1 19.500 9M6 15.500c2 2.300 4.500 4 6 5 1.500-1 4-2.700 6-5"/>'],
    ['hospital', '병원', 'Hospital', '<rect x="4" y="3" width="16" height="18" rx="1.500"/><path d="M12 7v6M9 10h6M10 21v-4h4v4"/>'],
    ['firstAid', '구급상자', 'First Aid', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M12 10.500v6M9 13.500h6"/>'],
    ['apple', '사과', 'Apple', '<path d="M12 7.500c-1.500-1.500-6-1.500-7 2.500-1 4 2 10 4.500 10 1 0 1.500-.5 2.500-.5s1.500.5 2.500.5c2.500 0 5.500-6 4.500-10-1-4-5.500-4-7-2.500z"/><path d="M12 7.500c0-2 1-3.500 3-4.500"/>'],
    ['coffee', '커피', 'Coffee', '<path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 11h1.500a2.500 2.500 0 0 1 0 5H17M8 2.500v3M12 2.500v3"/>'],
    ['utensils', '식사', 'Meal', '<path d="M6 3v7a2 2 0 0 0 4 0V3M8 3v18M17 21V3c-2 1-3 4-3 8h3"/>'],
    ['cake', '케이크', 'Cake', '<rect x="4" y="11" width="16" height="9" rx="1.500"/><path d="M4 15c2 1.500 4 1.500 5.300 0 1.300 1.500 4 1.500 5.400 0 1.300 1.500 3.300 1.500 5.300 0M8 11V8M12 11V8M16 11V8M8 5.500v.01M12 5.500v.01M16 5.500v.01"/>'],
    ['runner', '운동', 'Exercise', '<circle cx="14" cy="4.500" r="2"/><path d="M7 21l3-6 3 2v4M6 11l3-3h4l3 4h3M10 15l1.500-5"/>'],
    ['bed', '휴식', 'Rest', '<path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11.500" r="2"/>'],
    ['stethoscope', '청진기', 'Stethoscope', '<path d="M5 3v5a4.500 4.500 0 0 0 9 0V3M9.500 12.500v2a5 5 0 0 0 10 0V13"/><circle cx="19.500" cy="11" r="2"/><path d="M4 3h2M13 3h2"/>'],
    ['syringe', '주사기', 'Syringe', '<path d="M18 2.500l3.500 3.500M19.700 4.300L16 8M16.500 4.500l3 3M14.500 6.500l3 3-9 9H5.500v-3z"/><path d="M11 10l1.500 1.500M8.500 12.500L10 14M2.500 21.500l3-3"/>'],
    ['tooth', '치아', 'Tooth', '<path d="M7.500 3.500c-2.500 0-4 2-4 4.500 0 3 1.500 4 2 7s1 6 2.500 6 1.500-3 2-5 .8-2.500 2-2.500 1.500.5 2 2.500.5 5 2 5 2-3 2.500-6 2-4 2-7c0-2.500-1.500-4.500-4-4.500-2 0-3 1-4.500 1s-2.500-1-4.500-1z"/>'],
    ['bandage', '반창고', 'Bandage', '<rect x="1.800" y="8" width="20.400" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="M10.500 10.500h.01M13.500 10.500h.01M10.500 13.500h.01M13.500 13.500h.01"/>'],
    ['pizza', '피자', 'Pizza', '<path d="M12 21L3 6a13.500 13.500 0 0 1 18 0z"/><path d="M4.600 8.500a11 11 0 0 1 14.800 0M10 10.500h.01M14 12h.01M12 15.500h.01"/>'],
    ['glass', '물컵', 'Glass of Water', '<path d="M5.500 3h13l-1.700 17a1.500 1.500 0 0 1-1.500 1.500H8.700a1.500 1.500 0 0 1-1.500-1.500z"/><path d="M6.200 9.500c2-1 3.800-1 5.800 0s3.800 1 5.800 0"/>'],
  ]),
  group('leisure', '배움·여가', 'Learning & Leisure', '#65a30d', [
    ['book', '책', 'Book', '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19v2h15M9 7h6"/>'],
    ['certificate', '증서', 'Certificate', '<rect x="3" y="4" width="18" height="12" rx="1.500"/><path d="M7 8h10M7 11h6"/><circle cx="16" cy="16" r="2.500"/><path d="M14.500 18l-1 4 2.500-1.500 2.500 1.500-1-4"/>'],
    ['trophy', '트로피', 'Trophy', '<path d="M7 3h10v6a5 5 0 0 1-10 0z"/><path d="M7 5H4a3 3 0 0 0 3 5M17 5h3a3 3 0 0 1-3 5M12 14v4M8 21h8M9 18h6"/>'],
    ['medal', '메달', 'Medal', '<circle cx="12" cy="15" r="5"/><path d="M8.500 11.500L6 3h4l2 5 2-5h4l-2.500 8.500"/>'],
    ['ball', '공', 'Ball', '<circle cx="12" cy="12" r="9"/><path d="M12 8l3.300 2.400-1.300 3.900h-4l-1.300-3.900zM12 8V3.200M15.300 10.400l4.400-1.500M14 14.300l2.700 3.800M10 14.300l-2.700 3.800M8.700 10.400L4.300 8.900"/>'],
    ['bike', '자전거', 'Bicycle', '<circle cx="6" cy="16" r="3.500"/><circle cx="18" cy="16" r="3.500"/><path d="M6 16l4-7h5l3 7M10 9L8.500 6H6.500M12 16l3-7M14 5.500h2"/>'],
    ['gift', '선물', 'Gift', '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8c-1.500-3-5-4.500-5.500-2.500S10 8 12 8zM12 8c1.500-3 5-4.500 5.500-2.500S14 8 12 8z"/>'],
    ['palette', '팔레트', 'Palette', '<path d="M12 3a9 9 0 0 0 0 18c1.500 0 2-1 2-2s-1-1.500-1-2.500 1-1.500 2-1.500h2a4 4 0 0 0 4-4c0-4.500-4-8-9-8z"/><path d="M7.500 12h.01M9 8h.01M13 6.500h.01M16.500 9h.01"/>'],
    ['tent', '캠핑', 'Camping', '<path d="M2.500 20L12 4l9.500 16z"/><path d="M9 20l3-6 3 6M1.500 20h21"/>'],
    ['dice', '주사위', 'Dice', '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.500 8.500h.01M15.500 8.500h.01M12 12h.01M8.500 15.500h.01M15.500 15.500h.01"/>'],
    ['guitar', '기타', 'Guitar', '<path d="M14 10l6.500-6.500M18.500 2.500l3 3M13 6.500a4 4 0 0 0-3 1.500 3.500 3.500 0 0 1-2.500 1.500C5 9.700 3 11.700 3 14.500a6.500 6.500 0 0 0 6.500 6.500c2.800 0 4.800-2 5-4.500a3.500 3.500 0 0 1 1.500-2.500 4 4 0 0 0 1.500-3"/><circle cx="10" cy="14" r="1.800"/>'],
    ['pawn', '체스 말', 'Chess Pawn', '<circle cx="12" cy="6" r="3"/><path d="M9.500 10h5l-1 6h-3zM7 21l1.500-5h7L17 21z"/>'],
    ['umbrella', '우산', 'Umbrella', '<path d="M2.500 12a9.500 9.500 0 0 1 19 0z"/><path d="M12 12v6.500a2.500 2.500 0 0 1-5 0M12 2.500V3"/>'],
    ['ticket', '입장권', 'Ticket', '<path d="M3 7.500a1.500 1.500 0 0 1 1.500-1.500h15A1.500 1.500 0 0 1 21 7.500V10a2 2 0 0 0 0 4v2.500a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 16.500V14a2 2 0 0 0 0-4z"/><path d="M14 6v2M14 11v2M14 16v2"/>'],
    ['balloon', '풍선', 'Balloon', '<path d="M12 2.500c3.600 0 6 2.800 6 6.300 0 4-3 7.200-6 7.200s-6-3.200-6-7.200c0-3.500 2.400-6.300 6-6.300z"/><path d="M11 16l-.8 1.500h3.600L13 16M12 17.500c-1 1.300 1 2.500 0 4"/>'],
    ['kite', '연', 'Kite', '<path d="M12 2.500l6 6-6 9.500-6-9.500z"/><path d="M6 8.500h12M12 2.500v15.500M12 18c0 1.500-1.500 1.500-1.500 3M10.500 21c0-1 2-1.300 2.500 0"/>'],
  ]),
];

export const LIBRARY_ICONS = ICON_GROUPS.flatMap((g) => g.icons);
const BY_ID = new Map(LIBRARY_ICONS.map((item) => [item.id, item]));

/** A library icon by id (undefined if unknown: the file came from a newer version, say). */
export const libraryIcon = (id) => BY_ID.get(id);

// ───────────────────────── the user's own icons (kept in localStorage, shared by all windows)

export const MY_ICONS_KEY = 'myumlmaker.myIcons.v1';
export const MY_ICONS_MAX = 200;
/** A data URL larger than this is refused: localStorage holds about 5 MB in all. */
export const MY_ICON_MAX_BYTES = 256 * 1024;
const ICON_SRC = /^data:image\/(png|jpeg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i;
/** The picture files the user can add (ICO, BMP, PNG, GIF, AVIF, WEBP, SVG and JPEG). */
export const MY_ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'];
/** The data URL's media type for a picture file's extension. */
export const pictureMime = (extension) => ({ svg: 'svg+xml', jpg: 'jpeg', ico: 'x-icon' })[String(extension).toLowerCase()] ?? String(extension).toLowerCase();

/** Only pictures as data URLs: drawn with <image>, so nothing in them can run. */
export const isIconSource = (src) => typeof src === 'string' && ICON_SRC.test(src);

export function loadMyIcons(storage) {
  try {
    const list = JSON.parse(storage?.getItem(MY_ICONS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item) => item && typeof item.id === 'string' && isIconSource(item.src)).map((item) => ({ id: item.id, name: String(item.name ?? ''), src: item.src })) : [];
  } catch {
    return [];
  }
}

export function storeMyIcons(storage, list) {
  storage?.setItem(MY_ICONS_KEY, JSON.stringify(list));
}

/** The list with one more icon, or { error } saying why not. */
export function addMyIcon(list, { name, src }, id = `my-${Date.now().toString(36)}-${list.length}`) {
  if (!isIconSource(src)) return { error: 'type' };
  if (src.length > MY_ICON_MAX_BYTES) return { error: 'size' };
  if (list.length >= MY_ICONS_MAX) return { error: 'count' };
  const existing = list.find((item) => item.src === src);
  if (existing) return { list, icon: existing };
  const icon = { id, name: String(name ?? '').trim() || `#${list.length + 1}`, src };
  return { list: [...list, icon], icon };
}

export const removeMyIcon = (list, id) => list.filter((item) => item.id !== id);
