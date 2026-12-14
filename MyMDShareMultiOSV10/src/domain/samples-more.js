// More sample vaults of the start page (with the six of samples.js: twenty in all). Each entry is the tile
// ({ id, icon, ko: [title, line], en: [title, line] }), the note it opens with and a builder that
// returns { path: text } in Korean or English. The notes link only to notes of the same vault.

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };

/** A note with a frontmatter block ({ key: value | [values] }) and a body. */
function note(props, body) {
  const lines = Object.entries(props).map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(', ')}]` : v}`);
  return `---\n${lines.join('\n')}\n---\n${body.replace(/^\n+/, '')}${body.endsWith('\n') ? '' : '\n'}`;
}

const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

function recipes(ko) {
  return ko ? {
    '레시피 목차.md': note({ tags: ['요리'] }, `# 레시피 목차\n\n| 요리 | 시간 | 난이도 |\n| --- | --- | --- |\n| [[김치찌개]] | 30분 | 쉬움 |\n| [[계란말이]] | 10분 | 쉬움 |\n| [[토마토 파스타]] | 25분 | 보통 |\n\n\`\`\`query\ntag:#요리\n\`\`\`\n`),
    '김치찌개.md': note({ tags: ['요리', '찌개'], servings: 2, time: '30분' }, `# 김치찌개\n\n## 재료\n- [ ] 잘 익은 김치 1컵\n- [ ] 돼지고기 150g\n- [ ] 두부 반 모\n- [ ] 대파 1대\n\n## 순서\n1. 고기를 볶다가 김치를 넣고 더 볶는다.\n2. 물 2컵을 붓고 15분 끓인다.\n3. 두부와 대파를 넣고 5분 더 끓인다.\n\n> [!tip] 요령\n> 김치 국물을 조금 넣으면 맛이 깊어진다.\n`),
    '계란말이.md': note({ tags: ['요리', '반찬'], servings: 2, time: '10분' }, `# 계란말이\n\n- 달걀 4개, 소금 한 꼬집, 다진 파\n\n1. 달걀을 풀어 소금과 파를 넣는다.\n2. 약불에서 얇게 부어 돌돌 만다.\n\n곁들이기: [[김치찌개]]\n`),
    '토마토 파스타.md': note({ tags: ['요리', '양식'], servings: 2, time: '25분' }, `# 토마토 파스타\n\n${table(['재료', '양'], [['스파게티', '200g'], ['토마토 소스', '1컵'], ['마늘', '3쪽'], ['올리브유', '2큰술']])}\n\n1. 면을 8분 삶는다.\n2. 마늘을 볶고 소스를 넣어 끓인다.\n3. 면을 넣어 섞는다.\n`),
  } : {
    'Recipe index.md': note({ tags: ['cooking'] }, `# Recipe index\n\n| Dish | Time | Level |\n| --- | --- | --- |\n| [[Kimchi stew]] | 30 min | easy |\n| [[Rolled omelette]] | 10 min | easy |\n| [[Tomato pasta]] | 25 min | medium |\n\n\`\`\`query\ntag:#cooking\n\`\`\`\n`),
    'Kimchi stew.md': note({ tags: ['cooking', 'stew'], servings: 2, time: '30 min' }, `# Kimchi stew\n\n## Ingredients\n- [ ] 1 cup of ripe kimchi\n- [ ] 150 g pork\n- [ ] Half a block of tofu\n- [ ] 1 green onion\n\n## Steps\n1. Fry the pork, add the kimchi and fry a little more.\n2. Add 2 cups of water and boil for 15 minutes.\n3. Add tofu and onion and boil 5 more minutes.\n\n> [!tip] Tip\n> A little kimchi juice makes it richer.\n`),
    'Rolled omelette.md': note({ tags: ['cooking', 'side'], servings: 2, time: '10 min' }, `# Rolled omelette\n\n- 4 eggs, a pinch of salt, chopped green onion\n\n1. Beat the eggs with salt and onion.\n2. Pour thin layers over low heat and roll them up.\n\nServe with: [[Kimchi stew]]\n`),
    'Tomato pasta.md': note({ tags: ['cooking', 'western'], servings: 2, time: '25 min' }, `# Tomato pasta\n\n${table(['Ingredient', 'Amount'], [['Spaghetti', '200 g'], ['Tomato sauce', '1 cup'], ['Garlic', '3 cloves'], ['Olive oil', '2 tbsp']])}\n\n1. Boil the pasta for 8 minutes.\n2. Fry the garlic, add the sauce and simmer.\n3. Toss the pasta in.\n`),
  };
}

function reading(ko) {
  return ko ? {
    '독서 기록.md': note({ tags: ['독서'] }, `# 독서 기록\n\n${table(['책', '저자', '별점', '상태'], [['[[작은 습관]]', '가상 저자', '★★★★☆', '다 읽음'], ['[[생각의 지도]]', '가상 저자', '★★★★★', '다 읽음'], ['[[느린 여행]]', '가상 저자', '-', '읽는 중']])}\n\n## 올해 목표\n- [x] 10권\n- [ ] 20권\n`),
    '작은 습관.md': note({ tags: ['독서', '자기계발'], rating: 4, finished: isoDay(daysAgo(40)) }, `# 작은 습관\n\n> [!quote] 밑줄\n> 큰 변화는 작은 반복에서 시작된다.\n\n## 내 생각\n하루 한 쪽 읽기부터. [[생각의 지도]]와 함께 읽으면 좋다.\n`),
    '생각의 지도.md': note({ tags: ['독서', '인문'], rating: 5, finished: isoDay(daysAgo(12)) }, `# 생각의 지도\n\n\`\`\`mermaid\nmindmap\n  root((생각))\n    관찰\n    연결\n    표현\n\`\`\`\n\n- 관찰 → 연결 → 표현의 순서\n`),
    '느린 여행.md': note({ tags: ['독서', '에세이'], rating: '', progress: '45%' }, `# 느린 여행\n\n- [ ] 3장까지 읽기\n- [ ] 인상 깊은 문장 모으기\n`),
  } : {
    'Reading log.md': note({ tags: ['reading'] }, `# Reading log\n\n${table(['Book', 'Author', 'Rating', 'Status'], [['[[Tiny habits]]', 'Sample author', '★★★★☆', 'done'], ['[[Maps of thought]]', 'Sample author', '★★★★★', 'done'], ['[[Slow travel]]', 'Sample author', '-', 'reading']])}\n\n## This year\n- [x] 10 books\n- [ ] 20 books\n`),
    'Tiny habits.md': note({ tags: ['reading', 'self-help'], rating: 4, finished: isoDay(daysAgo(40)) }, `# Tiny habits\n\n> [!quote] Highlight\n> Big changes start with small repetitions.\n\n## My take\nStart with one page a day. Pairs well with [[Maps of thought]].\n`),
    'Maps of thought.md': note({ tags: ['reading', 'humanities'], rating: 5, finished: isoDay(daysAgo(12)) }, `# Maps of thought\n\n\`\`\`mermaid\nmindmap\n  root((Thinking))\n    Observe\n    Connect\n    Express\n\`\`\`\n\n- Observe → connect → express\n`),
    'Slow travel.md': note({ tags: ['reading', 'essay'], rating: '', progress: '45%' }, `# Slow travel\n\n- [ ] Read up to chapter 3\n- [ ] Collect favourite sentences\n`),
  };
}

function travel(ko) {
  const d = (n) => isoDay(daysAgo(-n));
  const canvas = (a, b, c) => JSON.stringify({
    nodes: [
      { id: 'a', type: 'file', file: a, x: -420, y: -100, width: 280, height: 200 },
      { id: 'b', type: 'file', file: b, x: -60, y: -100, width: 280, height: 200 },
      { id: 'c', type: 'file', file: c, x: 300, y: -100, width: 280, height: 200 },
    ],
    edges: [
      { id: 'e1', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left', toEnd: 'arrow' },
      { id: 'e2', fromNode: 'b', fromSide: 'right', toNode: 'c', toSide: 'left', toEnd: 'arrow' },
    ],
  }, null, 2);
  return ko ? {
    '여행 계획.md': note({ tags: ['여행'], start: d(20), end: d(23) }, `# 제주 여행\n\n- [[1일차]] → [[2일차]] → [[준비물]]\n- 동선: [[여행 동선.canvas]]\n\n## 예산\n${table(['항목', '금액'], [['항공', '180000'], ['숙소', '240000'], ['식비', '150000'], ['교통', '60000']])}\n`),
    '1일차.md': note({ tags: ['여행', '일정'], date: d(20) }, `# 1일차\n\n- [ ] 09:00 공항 도착\n- [ ] 12:00 해안 도로 점심\n- [ ] 17:00 숙소 체크인\n\n다음 날: [[2일차]]\n`),
    '2일차.md': note({ tags: ['여행', '일정'], date: d(21) }, `# 2일차\n\n- [ ] 오름 오르기\n- [ ] 시장 구경\n\n> [!warning] 날씨\n> 바람이 강하면 오름 대신 박물관.\n`),
    '준비물.md': note({ tags: ['여행', '체크리스트'] }, `# 준비물\n\n- [x] 신분증\n- [ ] 충전기\n- [ ] 우산\n- [ ] 편한 신발\n`),
    '여행 동선.canvas': canvas('1일차.md', '2일차.md', '준비물.md'),
  } : {
    'Trip plan.md': note({ tags: ['travel'], start: d(20), end: d(23) }, `# Island trip\n\n- [[Day 1]] → [[Day 2]] → [[Packing list]]\n- Route: [[Trip route.canvas]]\n\n## Budget\n${table(['Item', 'Amount'], [['Flights', '180'], ['Hotel', '240'], ['Food', '150'], ['Transport', '60']])}\n`),
    'Day 1.md': note({ tags: ['travel', 'itinerary'], date: d(20) }, `# Day 1\n\n- [ ] 09:00 Arrive at the airport\n- [ ] 12:00 Lunch on the coast road\n- [ ] 17:00 Hotel check-in\n\nNext: [[Day 2]]\n`),
    'Day 2.md': note({ tags: ['travel', 'itinerary'], date: d(21) }, `# Day 2\n\n- [ ] Hike a hill\n- [ ] Visit the market\n\n> [!warning] Weather\n> If it is too windy, the museum instead.\n`),
    'Packing list.md': note({ tags: ['travel', 'checklist'] }, `# Packing list\n\n- [x] ID card\n- [ ] Charger\n- [ ] Umbrella\n- [ ] Comfortable shoes\n`),
    'Trip route.canvas': canvas('Day 1.md', 'Day 2.md', 'Packing list.md'),
  };
}

function habits(ko) {
  const days = [6, 5, 4, 3, 2, 1, 0].map((n) => isoDay(daysAgo(n)));
  const marks = ['✅', '✅', '❌', '✅', '✅', '✅', '❌'];
  return ko ? {
    '습관 추적.md': note({ tags: ['습관'] }, `# 습관 추적\n\n${table(['날짜', '운동', '독서', '물 2L', '잠 7시간'], days.map((day, i) => [day, marks[i], marks[(i + 1) % 7], marks[(i + 2) % 7], marks[(i + 3) % 7]]))}\n\n- [[습관 목록]]\n- [[주간 돌아보기]]\n`),
    '습관 목록.md': note({ tags: ['습관'] }, `# 습관 목록\n\n- [ ] 운동 20분 #운동\n- [ ] 책 10쪽 #독서\n- [ ] 물 2리터\n- [ ] 11시 전에 자기\n\n> [!info] 규칙\n> 두 번 연속으로 빠뜨리지 않는다.\n`),
    '주간 돌아보기.md': note({ tags: ['습관', '회고'], week: days[0] }, `# 주간 돌아보기\n\n## 잘한 점\n- 운동을 5일 했다\n\n## 아쉬운 점\n- 늦게 잔 날이 많다\n\n## 다음 주\n- [ ] 알람을 10시 반으로\n\n← [[습관 추적]]\n`),
  } : {
    'Habit tracker.md': note({ tags: ['habits'] }, `# Habit tracker\n\n${table(['Date', 'Exercise', 'Reading', 'Water 2L', 'Sleep 7h'], days.map((day, i) => [day, marks[i], marks[(i + 1) % 7], marks[(i + 2) % 7], marks[(i + 3) % 7]]))}\n\n- [[Habit list]]\n- [[Weekly review]]\n`),
    'Habit list.md': note({ tags: ['habits'] }, `# Habit list\n\n- [ ] 20 minutes of exercise #exercise\n- [ ] 10 pages of a book #reading\n- [ ] 2 litres of water\n- [ ] In bed before 11\n\n> [!info] Rule\n> Never miss twice in a row.\n`),
    'Weekly review.md': note({ tags: ['habits', 'review'], week: days[0] }, `# Weekly review\n\n## Went well\n- Exercised five days\n\n## To improve\n- Too many late nights\n\n## Next week\n- [ ] Alarm at 10:30 pm\n\n← [[Habit tracker]]\n`),
  };
}

function budget(ko) {
  return ko ? {
    '가계부.md': note({ tags: ['가계부'], month: isoDay(new Date()).slice(0, 7) }, `# 이번 달 가계부\n\n${table(['분류', '예산', '지출'], [['식비', '400000', '362000'], ['교통', '100000', '84000'], ['주거', '600000', '600000'], ['여가', '150000', '191000'], ['저축', '500000', '500000']])}\n\n> [!tip] 차트로 보기\n> 표 안에서 마우스 오른쪽 단추 › **선택 영역을 차트로**를 누르면 차트 창이 열립니다.\n\n- [[지출 내역]]\n- [[저축 목표]]\n`),
    '지출 내역.md': note({ tags: ['가계부', '지출'] }, `# 지출 내역\n\n${table(['날짜', '내용', '금액', '분류'], [[isoDay(daysAgo(9)), '장보기', '58000', '식비'], [isoDay(daysAgo(7)), '교통카드 충전', '30000', '교통'], [isoDay(daysAgo(4)), '영화', '28000', '여가'], [isoDay(daysAgo(2)), '외식', '45000', '식비']])}\n`),
    '저축 목표.md': note({ tags: ['가계부', '목표'], target: 6000000 }, `# 저축 목표\n\n- [x] 비상금 3개월치\n- [ ] 여행 자금 200만 원\n- [ ] 노트북 교체\n\n달성률 $\\frac{3200000}{6000000} \\approx 53\\%$\n\n← [[가계부]]\n`),
  } : {
    'Budget.md': note({ tags: ['budget'], month: isoDay(new Date()).slice(0, 7) }, `# This month's budget\n\n${table(['Category', 'Budget', 'Spent'], [['Food', '400', '362'], ['Transport', '100', '84'], ['Housing', '600', '600'], ['Leisure', '150', '191'], ['Savings', '500', '500']])}\n\n> [!tip] See it as a chart\n> Right-click in the table › **Chart from selection** opens a chart window.\n\n- [[Expenses]]\n- [[Savings goals]]\n`),
    'Expenses.md': note({ tags: ['budget', 'expenses'] }, `# Expenses\n\n${table(['Date', 'What', 'Amount', 'Category'], [[isoDay(daysAgo(9)), 'Groceries', '58', 'Food'], [isoDay(daysAgo(7)), 'Transit card', '30', 'Transport'], [isoDay(daysAgo(4)), 'Cinema', '28', 'Leisure'], [isoDay(daysAgo(2)), 'Dinner out', '45', 'Food']])}\n`),
    'Savings goals.md': note({ tags: ['budget', 'goals'], target: 6000 }, `# Savings goals\n\n- [x] Three months of emergency money\n- [ ] 2000 for travel\n- [ ] A new laptop\n\nProgress $\\frac{3200}{6000} \\approx 53\\%$\n\n← [[Budget]]\n`),
  };
}

function novel(ko) {
  const canvas = (cards) => JSON.stringify({
    nodes: cards.map((text, i) => ({ id: `s${i + 1}`, type: 'text', x: -460 + i * 240, y: (i % 2) * 80 - 60, width: 210, height: 110, color: String((i % 6) + 1), text })),
    edges: cards.slice(1).map((_, i) => ({ id: `e${i + 1}`, fromNode: `s${i + 1}`, fromSide: 'right', toNode: `s${i + 2}`, toSide: 'left', toEnd: 'arrow' })),
  }, null, 2);
  return ko ? {
    '소설 개요.md': note({ tags: ['소설'], status: '초고' }, `# 등대지기의 겨울\n\n## 한 줄 요약\n외딴 섬의 등대지기가 폭풍 속에서 낯선 손님을 맞는다.\n\n- 인물: [[인물/서진]] · [[인물/하람]]\n- 줄거리: [[줄거리 보드.canvas]]\n- [[1장 - 폭풍 전야]]\n`),
    '인물/서진.md': note({ tags: ['소설', '인물'], age: 52, role: '주인공' }, `# 서진\n\n- 30년째 등대를 지킨다\n- 말수가 적고 기록을 좋아한다\n\n관계: [[인물/하람]]을 처음엔 의심한다.\n`),
    '인물/하람.md': note({ tags: ['소설', '인물'], age: 24, role: '손님' }, `# 하람\n\n- 폭풍 속에 표류해 온 젊은 항해사\n- 비밀: 섬에 온 이유가 따로 있다\n`),
    '1장 - 폭풍 전야.md': note({ tags: ['소설', '원고'], words: 120 }, `# 1장 - 폭풍 전야\n\n바다는 저녁부터 낮게 울었다. [[인물/서진|서진]]은 등잔의 심지를 다듬으며 창밖을 보았다.\n\n%% 메모: 하람의 등장은 2장 끝으로 미룬다 %%\n`),
    '줄거리 보드.canvas': canvas(['## 발단\n폭풍 예보', '## 전개\n표류자 구조', '## 위기\n등대가 꺼진다', '## 절정\n비밀이 드러난다', '## 결말\n봄의 배']),
  } : {
    'Novel overview.md': note({ tags: ['novel'], status: 'draft' }, `# The keeper's winter\n\n## Logline\nA lighthouse keeper on a remote island takes in a stranger during a storm.\n\n- Characters: [[Characters/Jin]] · [[Characters/Ram]]\n- Plot: [[Plot board.canvas]]\n- [[Chapter 1 - Before the storm]]\n`),
    'Characters/Jin.md': note({ tags: ['novel', 'character'], age: 52, role: 'lead' }, `# Jin\n\n- Has kept the light for thirty years\n- Quiet; loves keeping logs\n\nRelation: distrusts [[Characters/Ram]] at first.\n`),
    'Characters/Ram.md': note({ tags: ['novel', 'character'], age: 24, role: 'guest' }, `# Ram\n\n- A young sailor washed up in the storm\n- Secret: came to the island for another reason\n`),
    'Chapter 1 - Before the storm.md': note({ tags: ['novel', 'manuscript'], words: 120 }, `# Chapter 1 - Before the storm\n\nThe sea had moaned low since evening. [[Characters/Jin|Jin]] trimmed the wick and watched the window.\n\n%% Note: Ram arrives at the end of chapter 2 %%\n`),
    'Plot board.canvas': canvas(['## Setup\nA storm warning', '## Rising\nA castaway rescued', '## Crisis\nThe light goes out', '## Climax\nThe secret', '## End\nA boat in spring']),
  };
}

function lecture(ko) {
  return ko ? {
    '강의 목록.md': note({ tags: ['강의'] }, `# 데이터 구조 강의\n\n1. [[1주 - 배열과 리스트]]\n2. [[2주 - 스택과 큐]]\n3. [[3주 - 트리]]\n\n\`\`\`query\ntag:#시험\n\`\`\`\n`),
    '1주 - 배열과 리스트.md': note({ tags: ['강의', '시험'], week: 1 }, `# 1주 - 배열과 리스트\n\n${table(['연산', '배열', '연결 리스트'], [['읽기', 'O(1)', 'O(n)'], ['앞에 넣기', 'O(n)', 'O(1)'], ['끝에 넣기', 'O(1)*', 'O(1)']])}\n\n\\* 늘어나는 배열의 평균\n`),
    '2주 - 스택과 큐.md': note({ tags: ['강의', '시험'], week: 2 }, `# 2주 - 스택과 큐\n\n\`\`\`js\nconst stack = [];\nstack.push(1); stack.push(2);\nstack.pop(); // 2\n\`\`\`\n\n> [!question]- 큐는 어떤 순서?\n> 먼저 들어온 것이 먼저 나간다 (FIFO).\n`),
    '3주 - 트리.md': note({ tags: ['강의'], week: 3 }, `# 3주 - 트리\n\n\`\`\`mermaid\ngraph TD\n  A[8] --> B[3]\n  A --> C[10]\n  B --> D[1]\n  B --> E[6]\n\`\`\`\n\n높이 $h$ 인 이진 트리의 최대 노드 수: $2^{h+1} - 1$\n\n이전: [[2주 - 스택과 큐]]\n`),
  } : {
    'Course outline.md': note({ tags: ['course'] }, `# Data structures\n\n1. [[Week 1 - Arrays and lists]]\n2. [[Week 2 - Stacks and queues]]\n3. [[Week 3 - Trees]]\n\n\`\`\`query\ntag:#exam\n\`\`\`\n`),
    'Week 1 - Arrays and lists.md': note({ tags: ['course', 'exam'], week: 1 }, `# Week 1 - Arrays and lists\n\n${table(['Operation', 'Array', 'Linked list'], [['Read', 'O(1)', 'O(n)'], ['Insert at front', 'O(n)', 'O(1)'], ['Append', 'O(1)*', 'O(1)']])}\n\n\\* amortized for growing arrays\n`),
    'Week 2 - Stacks and queues.md': note({ tags: ['course', 'exam'], week: 2 }, `# Week 2 - Stacks and queues\n\n\`\`\`js\nconst stack = [];\nstack.push(1); stack.push(2);\nstack.pop(); // 2\n\`\`\`\n\n> [!question]- What order does a queue use?\n> First in, first out (FIFO).\n`),
    'Week 3 - Trees.md': note({ tags: ['course'], week: 3 }, `# Week 3 - Trees\n\n\`\`\`mermaid\ngraph TD\n  A[8] --> B[3]\n  A --> C[10]\n  B --> D[1]\n  B --> E[6]\n\`\`\`\n\nMost nodes in a binary tree of height $h$: $2^{h+1} - 1$\n\nPrevious: [[Week 2 - Stacks and queues]]\n`),
  };
}

function teamwiki(ko) {
  return ko ? {
    '팀 위키.md': note({ tags: ['위키'], aliases: ['홈'] }, `# 팀 위키\n\n> [!abstract] 처음 오셨나요?\n> [[온보딩]]부터 읽어 주세요.\n\n- [[온보딩]]\n- [[개발 규칙]]\n- [[자주 묻는 질문]]\n`),
    '온보딩.md': note({ tags: ['위키', '안내'] }, `# 온보딩\n\n## 첫 주\n- [ ] 계정 받기\n- [ ] [[개발 규칙]] 읽기\n- [ ] 짝 프로그래밍 1회\n\n## 연락처\n${table(['역할', '담당'], [['팀장', '김팀장'], ['인프라', '이담당']])}\n`),
    '개발 규칙.md': note({ tags: ['위키', '규칙'] }, `# 개발 규칙\n\n1. 모든 변경은 검토를 받는다.\n2. 시험이 통과해야 합친다.\n3. 커밋 메시지는 무엇을 왜 바꿨는지 쓴다.\n\n\`\`\`bash\ngit commit -m "로그인 오류 고침: 빈 비밀번호 처리"\n\`\`\`\n`),
    '자주 묻는 질문.md': note({ tags: ['위키', 'FAQ'] }, `# 자주 묻는 질문\n\n> [!question]- 휴가는 어떻게 신청하나요?\n> 달력에 적고 팀장에게 알립니다.\n\n> [!question]- 빌드가 깨졌어요\n> [[개발 규칙]]의 2번을 보세요.\n`),
  } : {
    'Team wiki.md': note({ tags: ['wiki'], aliases: ['Home'] }, `# Team wiki\n\n> [!abstract] New here?\n> Start with [[Onboarding]].\n\n- [[Onboarding]]\n- [[Engineering rules]]\n- [[FAQ]]\n`),
    'Onboarding.md': note({ tags: ['wiki', 'guide'] }, `# Onboarding\n\n## First week\n- [ ] Get your accounts\n- [ ] Read [[Engineering rules]]\n- [ ] One pairing session\n\n## Contacts\n${table(['Role', 'Who'], [['Lead', 'Kim'], ['Infrastructure', 'Lee']])}\n`),
    'Engineering rules.md': note({ tags: ['wiki', 'rules'] }, `# Engineering rules\n\n1. Every change is reviewed.\n2. Merge only when the tests pass.\n3. Commit messages say what changed and why.\n\n\`\`\`bash\ngit commit -m "Fix login error: handle empty passwords"\n\`\`\`\n`),
    'FAQ.md': note({ tags: ['wiki', 'faq'] }, `# FAQ\n\n> [!question]- How do I book a holiday?\n> Put it in the calendar and tell your lead.\n\n> [!question]- The build is broken\n> See rule 2 in [[Engineering rules]].\n`),
  };
}

function fitness(ko) {
  const rows = [6, 4, 2, 0].map((n, i) => [isoDay(daysAgo(n)), String(3 + i * 0.5), String(28 - i), String(60 + i * 5)]);
  return ko ? {
    '운동 기록.md': note({ tags: ['운동'] }, `# 운동 기록\n\n${table(['날짜', '달리기 km', '페이스 분', '스쿼트 회'], rows)}\n\n- [[운동 계획]]\n- [[스트레칭]]\n`),
    '운동 계획.md': note({ tags: ['운동', '계획'], goal: '5km 30분' }, `# 운동 계획\n\n${table(['요일', '종목'], [['월', '달리기'], ['수', '근력'], ['금', '달리기'], ['일', '[[스트레칭]]']])}\n\n> [!success] 목표\n> 한 달 안에 5km를 30분 안에.\n`),
    '스트레칭.md': note({ tags: ['운동'] }, `# 스트레칭\n\n- [ ] 목 돌리기 10회\n- [ ] 햄스트링 30초 × 2\n- [ ] 종아리 30초 × 2\n\n← [[운동 기록]]\n`),
  } : {
    'Workout log.md': note({ tags: ['fitness'] }, `# Workout log\n\n${table(['Date', 'Run km', 'Pace min', 'Squats'], rows)}\n\n- [[Training plan]]\n- [[Stretching]]\n`),
    'Training plan.md': note({ tags: ['fitness', 'plan'], goal: '5 km in 30 min' }, `# Training plan\n\n${table(['Day', 'Workout'], [['Mon', 'Run'], ['Wed', 'Strength'], ['Fri', 'Run'], ['Sun', '[[Stretching]]']])}\n\n> [!success] Goal\n> 5 km in under 30 minutes within a month.\n`),
    'Stretching.md': note({ tags: ['fitness'] }, `# Stretching\n\n- [ ] Neck rolls ×10\n- [ ] Hamstrings 30 s × 2\n- [ ] Calves 30 s × 2\n\n← [[Workout log]]\n`),
  };
}

function vocab(ko) {
  return ko ? {
    '단어장.md': note({ tags: ['외국어'] }, `# 영어 단어장\n\n- [[오늘의 단어]]\n- [[문법 메모]]\n- [[복습 카드]]\n\n\`\`\`query\ntag:#외울것\n\`\`\`\n`),
    '오늘의 단어.md': note({ tags: ['외국어', '외울것'], date: isoDay(new Date()) }, `# 오늘의 단어\n\n${table(['단어', '뜻', '예문'], [['curious', '궁금한', 'I am curious about it.'], ['gather', '모으다', 'Gather the notes.'], ['vivid', '생생한', 'A vivid dream.']])}\n`),
    '문법 메모.md': note({ tags: ['외국어', '문법'] }, `# 문법 메모\n\n## 현재완료\n- have + 과거분사\n- 경험·계속·완료\n\n> [!example] 예\n> I ==have lived== here for two years.\n`),
    '복습 카드.md': note({ tags: ['외국어', '외울것'] }, `# 복습 카드\n\n> [!question]- curious\n> 궁금한 — [[오늘의 단어]]\n\n> [!question]- 현재완료의 형태는?\n> have + 과거분사 — [[문법 메모]]\n`),
  } : {
    'Vocabulary.md': note({ tags: ['language'] }, `# Spanish vocabulary\n\n- [[Words of the day]]\n- [[Grammar notes]]\n- [[Review cards]]\n\n\`\`\`query\ntag:#memorize\n\`\`\`\n`),
    'Words of the day.md': note({ tags: ['language', 'memorize'], date: isoDay(new Date()) }, `# Words of the day\n\n${table(['Word', 'Meaning', 'Example'], [['curioso', 'curious', 'Soy curioso.'], ['reunir', 'to gather', 'Reunir las notas.'], ['vivo', 'vivid', 'Un sueño vivo.']])}\n`),
    'Grammar notes.md': note({ tags: ['language', 'grammar'] }, `# Grammar notes\n\n## Present perfect\n- haber + past participle\n- experience, duration, completion\n\n> [!example] Example\n> ==He vivido== aquí dos años.\n`),
    'Review cards.md': note({ tags: ['language', 'memorize'] }, `# Review cards\n\n> [!question]- curioso\n> curious — [[Words of the day]]\n\n> [!question]- Form of the present perfect?\n> haber + past participle — [[Grammar notes]]\n`),
  };
}

function devdocs(ko) {
  const seq = 'sequenceDiagram\n  participant C as Client\n  participant S as Server\n  participant D as DB\n  C->>S: POST /login\n  S->>D: SELECT user\n  D-->>S: row\n  S-->>C: 200 token';
  return ko ? {
    'API 문서.md': note({ tags: ['개발', '문서'], version: '1.2.0' }, `# API 문서\n\n- [[인증]]\n- [[오류 코드]]\n- [[변경 기록]]\n\n## 기본 주소\n\`https://api.example.com/v1\`\n`),
    '인증.md': note({ tags: ['개발', 'API'] }, `# 인증\n\n\`\`\`mermaid\n${seq}\n\`\`\`\n\n\`\`\`http\nPOST /v1/login\nContent-Type: application/json\n\n{ "user": "demo", "password": "****" }\n\`\`\`\n\n실패하면 [[오류 코드]]를 보세요.\n`),
    '오류 코드.md': note({ tags: ['개발', 'API'] }, `# 오류 코드\n\n${table(['코드', '뜻', '대처'], [['400', '잘못된 요청', '입력 확인'], ['401', '인증 필요', '[[인증]] 다시'], ['429', '요청 과다', '잠시 후 재시도'], ['500', '서버 오류', '관리자에게 알림']])}\n`),
    '변경 기록.md': note({ tags: ['개발'] }, `# 변경 기록\n\n## 1.2.0\n- 추가: 토큰 갱신\n- 고침: 429 응답에 재시도 시간\n\n## 1.1.0\n- 추가: [[오류 코드]] 표\n`),
  } : {
    'API docs.md': note({ tags: ['dev', 'docs'], version: '1.2.0' }, `# API docs\n\n- [[Authentication]]\n- [[Error codes]]\n- [[Changelog]]\n\n## Base URL\n\`https://api.example.com/v1\`\n`),
    'Authentication.md': note({ tags: ['dev', 'api'] }, `# Authentication\n\n\`\`\`mermaid\n${seq}\n\`\`\`\n\n\`\`\`http\nPOST /v1/login\nContent-Type: application/json\n\n{ "user": "demo", "password": "****" }\n\`\`\`\n\nOn failure see [[Error codes]].\n`),
    'Error codes.md': note({ tags: ['dev', 'api'] }, `# Error codes\n\n${table(['Code', 'Meaning', 'What to do'], [['400', 'Bad request', 'Check the input'], ['401', 'Not signed in', '[[Authentication]] again'], ['429', 'Too many requests', 'Retry later'], ['500', 'Server error', 'Tell the admins']])}\n`),
    'Changelog.md': note({ tags: ['dev'] }, `# Changelog\n\n## 1.2.0\n- Added: token refresh\n- Fixed: retry time in 429 answers\n\n## 1.1.0\n- Added: the [[Error codes]] table\n`),
  };
}

function roadmap(ko) {
  const t = isoDay(new Date());
  return ko ? {
    '제품 로드맵.md': note({ tags: ['기획'], quarter: '1분기' }, `# 제품 로드맵\n\n\`\`\`mermaid\ngantt\n  title 1분기\n  dateFormat YYYY-MM-DD\n  section 검색\n  빠른 검색 :a1, ${t}, 14d\n  section 공유\n  링크 공유 :after a1, 21d\n\`\`\`\n\n- [[사용자 이야기]]\n- [[기능 우선순위]]\n`),
    '사용자 이야기.md': note({ tags: ['기획', '사용자'] }, `# 사용자 이야기\n\n- [ ] 사용자로서 노트를 빨리 찾고 싶다 #검색\n- [ ] 사용자로서 링크 하나로 공유하고 싶다 #공유\n- [x] 사용자로서 어두운 테마를 쓰고 싶다 #화면\n`),
    '기능 우선순위.md': note({ tags: ['기획'] }, `# 기능 우선순위\n\n${table(['기능', '효과', '노력', '점수'], [['빠른 검색', '9', '3', '3.0'], ['링크 공유', '7', '5', '1.4'], ['오프라인', '6', '8', '0.75']])}\n\n점수 $= \\frac{효과}{노력}$ · 근거: [[사용자 이야기]]\n`),
  } : {
    'Product roadmap.md': note({ tags: ['planning'], quarter: 'Q1' }, `# Product roadmap\n\n\`\`\`mermaid\ngantt\n  title Q1\n  dateFormat YYYY-MM-DD\n  section Search\n  Quick search :a1, ${t}, 14d\n  section Sharing\n  Link sharing :after a1, 21d\n\`\`\`\n\n- [[User stories]]\n- [[Feature priorities]]\n`),
    'User stories.md': note({ tags: ['planning', 'users'] }, `# User stories\n\n- [ ] As a user I want to find notes fast #search\n- [ ] As a user I want to share with one link #sharing\n- [x] As a user I want a dark theme #ui\n`),
    'Feature priorities.md': note({ tags: ['planning'] }, `# Feature priorities\n\n${table(['Feature', 'Impact', 'Effort', 'Score'], [['Quick search', '9', '3', '3.0'], ['Link sharing', '7', '5', '1.4'], ['Offline', '6', '8', '0.75']])}\n\nScore $= \\frac{impact}{effort}$ · Source: [[User stories]]\n`),
  };
}

function contacts(ko) {
  return ko ? {
    '사람들.md': note({ tags: ['사람'] }, `# 사람들\n\n${table(['이름', '관계', '마지막 연락'], [['[[사람/박지민]]', '동료', isoDay(daysAgo(3))], ['[[사람/최유나]]', '고객', isoDay(daysAgo(20))]])}\n\n- [[연락할 일]]\n`),
    '사람/박지민.md': note({ tags: ['사람', '동료'], company: '예시 회사', birthday: '05-14' }, `# 박지민\n\n- 디자인 담당\n- 커피보다 차를 좋아함\n\n## 대화\n- ${isoDay(daysAgo(3))}: 새 화면 시안 이야기\n`),
    '사람/최유나.md': note({ tags: ['사람', '고객'], company: '예시 상사' }, `# 최유나\n\n- 구매 담당\n- [[연락할 일]]에 후속 연락 있음\n`),
    '연락할 일.md': note({ tags: ['사람', '할일'] }, `# 연락할 일\n\n- [ ] [[사람/최유나]]에게 견적서 보내기\n- [ ] [[사람/박지민]] 생일 축하\n`),
  } : {
    'People.md': note({ tags: ['people'] }, `# People\n\n${table(['Name', 'Relation', 'Last contact'], [['[[People/Jordan Park]]', 'colleague', isoDay(daysAgo(3))], ['[[People/Yuna Choi]]', 'client', isoDay(daysAgo(20))]])}\n\n- [[Follow-ups]]\n`),
    'People/Jordan Park.md': note({ tags: ['people', 'colleague'], company: 'Example Inc.', birthday: '05-14' }, `# Jordan Park\n\n- Works on design\n- Prefers tea to coffee\n\n## Conversations\n- ${isoDay(daysAgo(3))}: talked about the new screens\n`),
    'People/Yuna Choi.md': note({ tags: ['people', 'client'], company: 'Example Trading' }, `# Yuna Choi\n\n- Purchasing\n- A follow-up is in [[Follow-ups]]\n`),
    'Follow-ups.md': note({ tags: ['people', 'tasks'] }, `# Follow-ups\n\n- [ ] Send the quote to [[People/Yuna Choi]]\n- [ ] Birthday wishes for [[People/Jordan Park]]\n`),
  };
}

function slidesDeck(ko) {
  return ko ? {
    '발표 자료.md': note({ tags: ['발표'] }, `# 분기 보고\n\n2026년 4분기\n\n---\n\n## 성과\n\n- 사용자 32% 증가\n- 응답 속도 2배\n\n---\n\n## 숫자\n\n${table(['지표', '3분기', '4분기'], [['사용자', '1200', '1584'], ['매출', '80', '104']])}\n\n---\n\n## 다음 분기\n\n- [[발표 메모]] 참고\n`),
    '발표 메모.md': note({ tags: ['발표', '메모'] }, `# 발표 메모\n\n> [!tip] 슬라이드로 보기\n> [[발표 자료]]를 열고 **슬라이드 보기** 명령을 실행하세요. \`---\` 줄이 장을 나눕니다.\n\n- 2장: 숫자를 천천히 읽기\n- 마지막: 질문 받기\n`),
  } : {
    'Presentation.md': note({ tags: ['talk'] }, `# Quarterly report\n\nQ4 2026\n\n---\n\n## Highlights\n\n- Users up 32%\n- Twice as fast\n\n---\n\n## Numbers\n\n${table(['Metric', 'Q3', 'Q4'], [['Users', '1200', '1584'], ['Revenue', '80', '104']])}\n\n---\n\n## Next quarter\n\n- See [[Speaker notes]]\n`),
    'Speaker notes.md': note({ tags: ['talk', 'notes'] }, `# Speaker notes\n\n> [!tip] Show as slides\n> Open [[Presentation]] and run **Slides**. Lines of \`---\` split the slides.\n\n- Slide 2: read the numbers slowly\n- Last: take questions\n`),
  };
}

/** The extra tiles, in the order of the start page, with the note each opens with and its builder. */
export const MORE_SAMPLES = [
  { id: 'recipes', icon: 'note', ko: ['요리 레시피', '재료 체크리스트·조리 순서·표'], en: ['Recipes', 'Ingredient checklists, steps, tables'], start: ['레시피 목차.md', 'Recipe index.md'], build: recipes },
  { id: 'reading', icon: 'bookmark', ko: ['독서 기록', '별점·밑줄·마인드맵'], en: ['Reading log', 'Ratings, highlights, mind maps'], start: ['독서 기록.md', 'Reading log.md'], build: reading },
  { id: 'travel', icon: 'canvas', ko: ['여행 계획', '일정·예산·동선 캔버스'], en: ['Trip planner', 'Itinerary, budget, route canvas'], start: ['여행 계획.md', 'Trip plan.md'], build: travel },
  { id: 'habits', icon: 'checklist', ko: ['습관 추적', '날짜별 표·주간 회고'], en: ['Habit tracker', 'Tables by day, weekly review'], start: ['습관 추적.md', 'Habit tracker.md'], build: habits },
  { id: 'budget', icon: 'chart', ko: ['가계부', '예산 표와 차트·저축 목표'], en: ['Budget', 'Budget tables, charts, savings goals'], start: ['가계부.md', 'Budget.md'], build: budget },
  { id: 'novel', icon: 'docText', ko: ['소설 쓰기', '인물 카드·줄거리 보드·원고'], en: ['Novel writing', 'Characters, plot board, manuscript'], start: ['소설 개요.md', 'Novel overview.md'], build: novel },
  { id: 'lecture', icon: 'numbered', ko: ['강의 노트', '주차별 정리·다이어그램·문제'], en: ['Lecture notes', 'Weekly notes, diagrams, questions'], start: ['강의 목록.md', 'Course outline.md'], build: lecture },
  { id: 'teamwiki', icon: 'website', ko: ['팀 위키', '온보딩·규칙·자주 묻는 질문'], en: ['Team wiki', 'Onboarding, rules, FAQ'], start: ['팀 위키.md', 'Team wiki.md'], build: teamwiki },
  { id: 'fitness', icon: 'chartLine', ko: ['운동 기록', '기록 표·주간 계획·스트레칭'], en: ['Workout log', 'Logs, weekly plan, stretching'], start: ['운동 기록.md', 'Workout log.md'], build: fitness },
  { id: 'vocab', icon: 'fontCase', ko: ['외국어 단어장', '단어 표·문법·복습 카드'], en: ['Vocabulary', 'Word tables, grammar, review cards'], start: ['단어장.md', 'Vocabulary.md'], build: vocab },
  { id: 'devdocs', icon: 'codeBlock', ko: ['개발 문서', 'API·시퀀스 다이어그램·변경 기록'], en: ['Developer docs', 'API, sequence diagrams, changelog'], start: ['API 문서.md', 'API docs.md'], build: devdocs },
  { id: 'roadmap', icon: 'mermaid', ko: ['제품 로드맵', '간트 차트·사용자 이야기·우선순위'], en: ['Product roadmap', 'Gantt chart, user stories, priorities'], start: ['제품 로드맵.md', 'Product roadmap.md'], build: roadmap },
  { id: 'contacts', icon: 'mention', ko: ['인맥 관리', '사람 노트·연락 기록·할 일'], en: ['People', 'Person notes, contacts, follow-ups'], start: ['사람들.md', 'People.md'], build: contacts },
  { id: 'slides', icon: 'slides', ko: ['발표 자료', '---로 나눈 슬라이드·발표 메모'], en: ['Presentation', 'Slides split by ---, speaker notes'], start: ['발표 자료.md', 'Presentation.md'], build: slidesDeck },
];
