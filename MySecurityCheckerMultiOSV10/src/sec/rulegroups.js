// The kinds of rules, by the first word of their names.
import { L } from '../i18n.js';

export const RULE_GROUPS = () => ({ host: [L('컴퓨터·서버', 'Computers and servers'), 'desktop'], net: [L('네트워크', 'Network'), 'tplNetwork'], tls: ['TLS', 'lock'], web: [L('웹 사이트', 'Web sites'), 'globe'], code: [L('소스 코드', 'Source code'), 'source'], conf: [L('설정 파일', 'Configuration'), 'gear'], secret: [L('비밀 정보', 'Secrets'), 'key'], vuln: [L('알려진 취약점', 'Known vulnerabilities'), 'bug'], file: [L('파일 변조·위협', 'Tampering and threats'), 'shield'], traffic: [L('네트워크 기록', 'Recorded traffic'), 'tplNetwork'], lib: [L('라이브러리 정책', 'Library policy'), 'package'], pii: [L('개인정보', 'Personal data'), 'user'], db: [L('데이터베이스', 'Databases'), 'database'], cloud: [L('클라우드', 'Cloud accounts'), 'online'], image: [L('컨테이너 이미지', 'Container images'), 'layers'], import: [L('가져온 결과', 'Imported findings'), 'importFile'], ai: ['AI', 'ai'] });
export const ruleGroup = (r) => r.id.split('.')[0];
