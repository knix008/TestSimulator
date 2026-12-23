/**
 * What the program can show, in one place for both sides: the pages import this file, and
 * src-tauri/core compiles it in and reads everything after "export default " as JSON. So
 * below that line it must stay plain JSON: double quotes, no comments, no trailing commas.
 *
 *   areas    the cards, in the order they stand; "news" ones are filled from the sites and
 *            belong to a group in Settings, "info" ones have a reader each
 *   sites    for each area a site covers: which reader understands its pages, and their
 *            addresses. {edition} becomes the edition of the language in use, and
 *            {korean|english} the words to look for
 *   cities   the places weather can be shown for
 *   markets  Yahoo Finance symbols and the card each is on; "times" multiplies the price
 *
 * A new host must also go into SITES of src-tauri/core/src/fetch.rs.
 */
export default {
  "areas": [
    {"id": "date", "kind": "info", "icon": "date"},
    {"id": "weather", "kind": "info", "icon": "weather"},
    {"id": "top", "kind": "news", "icon": "top", "group": "main"},
    {"id": "rank", "kind": "news", "icon": "rank", "group": "main"},
    {"id": "politics", "kind": "news", "icon": "politics", "group": "nation"},
    {"id": "northkorea", "kind": "news", "icon": "northkorea", "group": "nation"},
    {"id": "society", "kind": "news", "icon": "society", "group": "nation"},
    {"id": "local", "kind": "news", "icon": "local", "group": "nation"},
    {"id": "education", "kind": "news", "icon": "education", "group": "nation"},
    {"id": "opinion", "kind": "news", "icon": "opinion", "group": "nation"},
    {"id": "economy", "kind": "news", "icon": "economy", "group": "money"},
    {"id": "stocks", "kind": "news", "icon": "stocks", "group": "money"},
    {"id": "estate", "kind": "news", "icon": "estate", "group": "money"},
    {"id": "rates", "kind": "info", "icon": "rates"},
    {"id": "markets", "kind": "info", "icon": "markets"},
    {"id": "world", "kind": "news", "icon": "world", "group": "world"},
    {"id": "america", "kind": "news", "icon": "america", "group": "world"},
    {"id": "asia", "kind": "news", "icon": "asia", "group": "world"},
    {"id": "europe", "kind": "news", "icon": "europe", "group": "world"},
    {"id": "mideast", "kind": "news", "icon": "mideast", "group": "world"},
    {"id": "tech", "kind": "news", "icon": "tech", "group": "tech"},
    {"id": "ai", "kind": "news", "icon": "ai", "group": "tech"},
    {"id": "science", "kind": "news", "icon": "science", "group": "tech"},
    {"id": "game", "kind": "news", "icon": "game", "group": "tech"},
    {"id": "car", "kind": "news", "icon": "car", "group": "tech"},
    {"id": "culture", "kind": "news", "icon": "culture", "group": "life"},
    {"id": "health", "kind": "news", "icon": "health", "group": "life"},
    {"id": "travel", "kind": "news", "icon": "travel", "group": "life"},
    {"id": "environment", "kind": "news", "icon": "environment", "group": "life"},
    {"id": "sports", "kind": "news", "icon": "sports", "group": "life"},
    {"id": "entertainment", "kind": "news", "icon": "entertainment", "group": "life"},
    {"id": "books", "kind": "info", "icon": "books"},
    {"id": "trends", "kind": "info", "icon": "trends"},
    {"id": "history", "kind": "info", "icon": "history"},
    {"id": "trivia", "kind": "info", "icon": "trivia"}
  ],
  "sites": [
    {
      "id": "naver", "name": {"ko": "네이버", "en": "Naver"}, "color": "#03c75a", "home": "https://news.naver.com/",
      "areas": {
        "top": {"read": "naverHome", "urls": ["https://news.naver.com/"]},
        "rank": {"read": "naverRank", "urls": ["https://news.naver.com/main/ranking/popularDay.naver"]},
        "politics": {"read": "naverSection", "urls": ["https://news.naver.com/section/100"]},
        "society": {"read": "naverSection", "urls": ["https://news.naver.com/section/102"]},
        "local": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/102/256"]},
        "education": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/102/250"]},
        "economy": {"read": "naverSection", "urls": ["https://news.naver.com/section/101"]},
        "stocks": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/101/258"]},
        "estate": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/101/260"]},
        "world": {"read": "naverSection", "urls": ["https://news.naver.com/section/104"]},
        "america": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/104/232"]},
        "asia": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/104/231"]},
        "europe": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/104/233"]},
        "mideast": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/104/234"]},
        "tech": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/105/230", "https://news.naver.com/breakingnews/section/105/226", "https://news.naver.com/breakingnews/section/105/731"]},
        "science": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/105/228"]},
        "game": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/105/229"]},
        "car": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/103/239"]},
        "culture": {"read": "naverSection", "urls": ["https://news.naver.com/section/103"]},
        "health": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/103/241"]},
        "travel": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/103/237", "https://news.naver.com/breakingnews/section/103/238"]},
        "environment": {"read": "naverSection", "urls": ["https://news.naver.com/breakingnews/section/102/252"]},
        "sports": {"read": "naverSports", "urls": ["https://api-gw.sports.naver.com/news/articles/kbaseball?sort=latest&page=1&pageSize=10", "https://api-gw.sports.naver.com/news/articles/wfootball?sort=latest&page=1&pageSize=10", "https://api-gw.sports.naver.com/news/articles/general?sort=latest&page=1&pageSize=10"]},
        "entertainment": {"read": "naverStars", "urls": ["https://api-gw.entertain.naver.com/ranking/most-viewed"]}
      }
    },
    {
      "id": "daum", "name": {"ko": "다음", "en": "Daum"}, "color": "#3b82f6", "home": "https://news.daum.net/",
      "areas": {
        "top": {"read": "daum", "urls": ["https://news.daum.net/"]},
        "politics": {"read": "daum", "urls": ["https://news.daum.net/politics"]},
        "society": {"read": "daum", "urls": ["https://news.daum.net/society"]},
        "economy": {"read": "daum", "urls": ["https://news.daum.net/economy"]},
        "world": {"read": "daum", "urls": ["https://news.daum.net/world"]},
        "tech": {"read": "daum", "urls": ["https://news.daum.net/tech"]},
        "culture": {"read": "daum", "urls": ["https://news.daum.net/culture"]},
        "environment": {"read": "daum", "urls": ["https://news.daum.net/climate"]},
        "entertainment": {"read": "daum", "urls": ["https://entertain.daum.net/"]}
      }
    },
    {
      "id": "google", "name": {"ko": "구글 뉴스", "en": "Google News"}, "color": "#ea4335", "home": "https://news.google.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://news.google.com/rss?{edition}"]},
        "politics": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/NATION?{edition}"]},
        "northkorea": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={북한 when:1d|North Korea when:1d}&{edition}"]},
        "education": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={교육부 OR 대입 OR 교육청 when:1d|education schools when:1d}&{edition}"]},
        "economy": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/BUSINESS?{edition}"]},
        "estate": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={부동산 OR 아파트 분양 when:1d|real estate housing when:1d}&{edition}"]},
        "world": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/WORLD?{edition}"]},
        "america": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={미국 OR 트럼프 when:1d|Latin America OR Canada when:1d}&{edition}"]},
        "asia": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={중국 OR 일본 OR 동남아 when:1d|China OR Japan OR India when:1d}&{edition}"]},
        "europe": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={유럽 OR 우크라이나 OR 러시아 when:1d|Europe OR Ukraine when:1d}&{edition}"]},
        "mideast": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={중동 OR 이스라엘 OR 이란 when:1d|Middle East OR Israel OR Iran when:1d}&{edition}"]},
        "tech": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?{edition}"]},
        "ai": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={인공지능 OR 생성형AI when:1d|artificial intelligence when:1d}&{edition}"]},
        "science": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/SCIENCE?{edition}"]},
        "game": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={게임업계 OR 신작 게임 when:1d|video games when:1d}&{edition}"]},
        "car": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={신차 OR 전기차 OR 완성차 -다나와 when:1d|electric vehicles OR carmaker when:1d}&{edition}"]},
        "health": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/HEALTH?{edition}"]},
        "travel": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={관광 OR 여행지 when:1d|travel tourism when:1d}&{edition}"]},
        "environment": {"read": "rss", "urls": ["https://news.google.com/rss/search?q={기후변화 OR 탄소중립 OR 환경부 when:1d|climate change when:1d}&{edition}"]},
        "sports": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/SPORTS?{edition}"]},
        "entertainment": {"read": "rss", "urls": ["https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?{edition}"]}
      }
    },
    {
      "id": "nate", "name": {"ko": "네이트", "en": "Nate"}, "color": "#e4002b", "home": "https://news.nate.com/",
      "areas": {
        "rank": {"read": "nate", "urls": ["https://news.nate.com/rank/interest?sc=all"]},
        "sports": {"read": "nate", "urls": ["https://news.nate.com/rank/interest?sc=spo"]},
        "entertainment": {"read": "nate", "urls": ["https://news.nate.com/rank/interest?sc=ent"]}
      }
    },
    {
      "id": "yna", "name": {"ko": "연합뉴스", "en": "Yonhap"}, "color": "#0a4da2", "home": "https://www.yna.co.kr/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/news.xml"]},
        "politics": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/politics.xml"]},
        "northkorea": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/northkorea.xml"]},
        "society": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/society.xml"]},
        "local": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/local.xml"]},
        "economy": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/economy.xml"]},
        "stocks": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/market.xml"]},
        "world": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/international.xml"]},
        "culture": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/culture.xml"]},
        "health": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/health.xml"]},
        "sports": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/sports.xml"]},
        "entertainment": {"read": "rss", "urls": ["https://www.yna.co.kr/rss/entertainment.xml"]}
      }
    },
    {
      "id": "sbs", "name": {"ko": "SBS", "en": "SBS"}, "color": "#2b6cff", "home": "https://news.sbs.co.kr/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/headlineRssFeed.do?plink=RSSREADER"]},
        "politics": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER"]},
        "society": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=03&plink=RSSREADER"]},
        "economy": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=02&plink=RSSREADER"]},
        "world": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=07&plink=RSSREADER"]},
        "culture": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=08&plink=RSSREADER"]},
        "sports": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=09&plink=RSSREADER"]},
        "entertainment": {"read": "rss", "urls": ["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=14&plink=RSSREADER"]}
      }
    },
    {
      "id": "jtbc", "name": {"ko": "JTBC", "en": "JTBC"}, "color": "#7b3fe4", "home": "https://news.jtbc.co.kr/",
      "areas": {
        "politics": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/politics"]},
        "society": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/society"]},
        "economy": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/economy"]},
        "world": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/international"]},
        "culture": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/culture"]},
        "sports": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/sports"]},
        "entertainment": {"read": "rss", "urls": ["https://news-ex.jtbc.co.kr/v1/get/rss/section/entertainment"]}
      }
    },
    {
      "id": "chosun", "name": {"ko": "조선일보", "en": "Chosun Ilbo"}, "color": "#c1272d", "home": "https://www.chosun.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml"]},
        "politics": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/politics/?outputType=xml"]},
        "society": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/national/?outputType=xml"]},
        "opinion": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/opinion/?outputType=xml"]},
        "economy": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/economy/?outputType=xml"]},
        "world": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/international/?outputType=xml"]},
        "culture": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/culture-life/?outputType=xml"]},
        "sports": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/sports/?outputType=xml"]},
        "entertainment": {"read": "rss", "urls": ["https://www.chosun.com/arc/outboundfeeds/rss/category/entertainments/?outputType=xml"]}
      }
    },
    {
      "id": "donga", "name": {"ko": "동아일보", "en": "Dong-A Ilbo"}, "color": "#0b7a4b", "home": "https://www.donga.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://rss.donga.com/total.xml"]},
        "politics": {"read": "rss", "urls": ["https://rss.donga.com/politics.xml"]},
        "society": {"read": "rss", "urls": ["https://rss.donga.com/national.xml"]},
        "opinion": {"read": "rss", "urls": ["https://rss.donga.com/editorials.xml"]},
        "economy": {"read": "rss", "urls": ["https://rss.donga.com/economy.xml"]},
        "world": {"read": "rss", "urls": ["https://rss.donga.com/international.xml"]},
        "tech": {"read": "rss", "urls": ["https://rss.donga.com/science.xml"]},
        "culture": {"read": "rss", "urls": ["https://rss.donga.com/culture.xml"]},
        "health": {"read": "rss", "urls": ["https://rss.donga.com/health.xml"]},
        "travel": {"read": "rss", "urls": ["https://rss.donga.com/travel.xml"]},
        "sports": {"read": "rss", "urls": ["https://rss.donga.com/sports.xml"]},
        "entertainment": {"read": "rss", "urls": ["https://rss.donga.com/entertainment.xml"]}
      }
    },
    {
      "id": "hani", "name": {"ko": "한겨레", "en": "Hankyoreh"}, "color": "#16a085", "home": "https://www.hani.co.kr/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/"]},
        "politics": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/politics"]},
        "society": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/society"]},
        "opinion": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/opinion"]},
        "economy": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/economy"]},
        "world": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/international"]},
        "science": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/science"]},
        "culture": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/culture"]},
        "sports": {"read": "rss", "urls": ["https://www.hani.co.kr/rss/sports"]}
      }
    },
    {
      "id": "khan", "name": {"ko": "경향신문", "en": "Kyunghyang"}, "color": "#e67e22", "home": "https://www.khan.co.kr/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/total_news.xml"]},
        "politics": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/politic_news.xml"]},
        "society": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/society_news.xml"]},
        "local": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/local_news.xml"]},
        "opinion": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/opinion_news.xml"]},
        "economy": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/economy_news.xml"]},
        "world": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/kh_world.xml"]},
        "science": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/science_news.xml"]},
        "culture": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/culture_news.xml"]},
        "sports": {"read": "rss", "urls": ["https://www.khan.co.kr/rss/rssdata/kh_sports.xml"]}
      }
    },
    {
      "id": "mk", "name": {"ko": "매일경제", "en": "Maeil Business"}, "color": "#f39200", "home": "https://www.mk.co.kr/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/30000001/"]},
        "politics": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/30200030/"]},
        "society": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/50400012/"]},
        "economy": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/30100041/"]},
        "stocks": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/50200011/"]},
        "estate": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/50300009/"]},
        "world": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/30300018/"]},
        "game": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/50700001/"]},
        "culture": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/30000023/"]},
        "sports": {"read": "rss", "urls": ["https://www.mk.co.kr/rss/71000001/"]}
      }
    },
    {
      "id": "hankyung", "name": {"ko": "한국경제", "en": "Korea Economic"}, "color": "#1d3f8f", "home": "https://www.hankyung.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://www.hankyung.com/feed/all-news"]},
        "politics": {"read": "rss", "urls": ["https://www.hankyung.com/feed/politics"]},
        "society": {"read": "rss", "urls": ["https://www.hankyung.com/feed/society"]},
        "opinion": {"read": "rss", "urls": ["https://www.hankyung.com/feed/opinion"]},
        "economy": {"read": "rss", "urls": ["https://www.hankyung.com/feed/economy"]},
        "stocks": {"read": "rss", "urls": ["https://www.hankyung.com/feed/finance"]},
        "estate": {"read": "rss", "urls": ["https://www.hankyung.com/feed/realestate"]},
        "world": {"read": "rss", "urls": ["https://www.hankyung.com/feed/international"]},
        "tech": {"read": "rss", "urls": ["https://www.hankyung.com/feed/it"]},
        "culture": {"read": "rss", "urls": ["https://www.hankyung.com/feed/life"]},
        "sports": {"read": "rss", "urls": ["https://www.hankyung.com/feed/sports"]},
        "entertainment": {"read": "rss", "urls": ["https://www.hankyung.com/feed/entertainment"]}
      }
    },
    {
      "id": "etnews", "name": {"ko": "전자신문", "en": "ETNews"}, "color": "#0099d8", "home": "https://www.etnews.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://rss.etnews.com/Section901.xml"]},
        "tech": {"read": "rss", "urls": ["https://rss.etnews.com/03.xml", "https://rss.etnews.com/06.xml"]},
        "ai": {"read": "rss", "urls": ["https://rss.etnews.com/04.xml"]}
      }
    },
    {
      "id": "zdnet", "name": {"ko": "지디넷코리아", "en": "ZDNet Korea"}, "color": "#b5121b", "home": "https://zdnet.co.kr/",
      "areas": {
        "tech": {"read": "rss", "urls": ["https://feeds.feedburner.com/zdkorea"]}
      }
    },
    {
      "id": "aitimes", "name": {"ko": "AI타임스", "en": "AI Times"}, "color": "#5b3df5", "home": "https://www.aitimes.com/",
      "areas": {
        "ai": {"read": "rss", "urls": ["https://www.aitimes.com/rss/allArticle.xml"]}
      }
    },
    {
      "id": "ainews", "name": {"ko": "인공지능신문", "en": "AI News Korea"}, "color": "#00897b", "home": "https://www.aitimes.kr/",
      "areas": {
        "ai": {"read": "rss", "urls": ["https://www.aitimes.kr/rss/allArticle.xml"]}
      }
    },
    {
      "id": "inven", "name": {"ko": "인벤", "en": "Inven"}, "color": "#d32f2f", "home": "https://www.inven.co.kr/webzine/",
      "areas": {
        "game": {"read": "rss", "urls": ["https://webzine.inven.co.kr/news/rss.php"]}
      }
    },
    {
      "id": "gamemeca", "name": {"ko": "게임메카", "en": "GameMeca"}, "color": "#f57c00", "home": "https://www.gamemeca.com/",
      "areas": {
        "game": {"read": "rss", "urls": ["https://www.gamemeca.com/rss.php"]}
      }
    },
    {
      "id": "hchosun", "name": {"ko": "헬스조선", "en": "Health Chosun"}, "color": "#2e7d32", "home": "https://health.chosun.com/",
      "areas": {
        "health": {"read": "rss", "urls": ["https://health.chosun.com/site/data/rss/rss.xml"]}
      }
    },
    {
      "id": "bbc", "name": {"ko": "BBC", "en": "BBC"}, "color": "#b80000", "home": "https://www.bbc.com/news",
      "areas": {
        "top": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/rss.xml"]},
        "economy": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/business/rss.xml"]},
        "world": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/world/rss.xml"]},
        "america": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml"]},
        "asia": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/world/asia/rss.xml"]},
        "europe": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/world/europe/rss.xml"]},
        "mideast": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/world/middle_east/rss.xml", "https://feeds.bbci.co.uk/news/world/africa/rss.xml"]},
        "tech": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/technology/rss.xml"]},
        "science": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"]},
        "culture": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml"]},
        "health": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/news/health/rss.xml"]},
        "sports": {"read": "rss", "urls": ["https://feeds.bbci.co.uk/sport/rss.xml"]}
      }
    },
    {
      "id": "nyt", "name": {"ko": "뉴욕타임스", "en": "New York Times"}, "color": "#555f6b", "home": "https://www.nytimes.com/",
      "areas": {
        "top": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml"]},
        "opinion": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Opinion.xml"]},
        "economy": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Business.xml"]},
        "world": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/World.xml"]},
        "america": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/US.xml", "https://rss.nytimes.com/services/xml/rss/nyt/Americas.xml"]},
        "asia": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/AsiaPacific.xml"]},
        "europe": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Europe.xml"]},
        "mideast": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/MiddleEast.xml"]},
        "tech": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml"]},
        "science": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Science.xml"]},
        "culture": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml"]},
        "health": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Health.xml"]},
        "travel": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Travel.xml"]},
        "environment": {"read": "rss", "urls": ["https://rss.nytimes.com/services/xml/rss/nyt/Climate.xml"]}
      }
    },
    {
      "id": "techcrunch", "name": {"ko": "테크크런치", "en": "TechCrunch"}, "color": "#0a9e01", "home": "https://techcrunch.com/",
      "areas": {
        "ai": {"read": "rss", "urls": ["https://techcrunch.com/category/artificial-intelligence/feed/"]}
      }
    }
  ],
  "cities": [
    {"id": "seoul", "ko": "서울", "en": "Seoul", "lat": 37.57, "lon": 126.98},
    {"id": "incheon", "ko": "인천", "en": "Incheon", "lat": 37.46, "lon": 126.71},
    {"id": "suwon", "ko": "수원", "en": "Suwon", "lat": 37.26, "lon": 127.03},
    {"id": "chuncheon", "ko": "춘천", "en": "Chuncheon", "lat": 37.88, "lon": 127.73},
    {"id": "gangneung", "ko": "강릉", "en": "Gangneung", "lat": 37.75, "lon": 128.88},
    {"id": "cheongju", "ko": "청주", "en": "Cheongju", "lat": 36.64, "lon": 127.49},
    {"id": "daejeon", "ko": "대전", "en": "Daejeon", "lat": 36.35, "lon": 127.38},
    {"id": "sejong", "ko": "세종", "en": "Sejong", "lat": 36.48, "lon": 127.29},
    {"id": "jeonju", "ko": "전주", "en": "Jeonju", "lat": 35.82, "lon": 127.15},
    {"id": "gwangju", "ko": "광주", "en": "Gwangju", "lat": 35.16, "lon": 126.85},
    {"id": "daegu", "ko": "대구", "en": "Daegu", "lat": 35.87, "lon": 128.6},
    {"id": "pohang", "ko": "포항", "en": "Pohang", "lat": 36.02, "lon": 129.34},
    {"id": "ulsan", "ko": "울산", "en": "Ulsan", "lat": 35.54, "lon": 129.31},
    {"id": "changwon", "ko": "창원", "en": "Changwon", "lat": 35.23, "lon": 128.68},
    {"id": "busan", "ko": "부산", "en": "Busan", "lat": 35.18, "lon": 129.08},
    {"id": "jeju", "ko": "제주", "en": "Jeju", "lat": 33.5, "lon": 126.53},
    {"id": "tokyo", "ko": "도쿄", "en": "Tokyo", "lat": 35.68, "lon": 139.69},
    {"id": "beijing", "ko": "베이징", "en": "Beijing", "lat": 39.9, "lon": 116.4},
    {"id": "singapore", "ko": "싱가포르", "en": "Singapore", "lat": 1.35, "lon": 103.82},
    {"id": "london", "ko": "런던", "en": "London", "lat": 51.51, "lon": -0.13},
    {"id": "paris", "ko": "파리", "en": "Paris", "lat": 48.85, "lon": 2.35},
    {"id": "newyork", "ko": "뉴욕", "en": "New York", "lat": 40.71, "lon": -74.01},
    {"id": "losangeles", "ko": "로스앤젤레스", "en": "Los Angeles", "lat": 34.05, "lon": -118.24}
  ],
  "markets": [
    {"symbol": "KRW=X", "group": "rates", "ko": "미국 달러", "en": "US dollar", "digits": 2},
    {"symbol": "JPYKRW=X", "group": "rates", "ko": "일본 100엔", "en": "100 Japanese yen", "digits": 2, "times": 100},
    {"symbol": "EURKRW=X", "group": "rates", "ko": "유로", "en": "Euro", "digits": 2},
    {"symbol": "CNYKRW=X", "group": "rates", "ko": "중국 위안", "en": "Chinese yuan", "digits": 2},
    {"symbol": "GBPKRW=X", "group": "rates", "ko": "영국 파운드", "en": "British pound", "digits": 2},
    {"symbol": "AUDKRW=X", "group": "rates", "ko": "호주 달러", "en": "Australian dollar", "digits": 2},
    {"symbol": "CADKRW=X", "group": "rates", "ko": "캐나다 달러", "en": "Canadian dollar", "digits": 2},
    {"symbol": "CHFKRW=X", "group": "rates", "ko": "스위스 프랑", "en": "Swiss franc", "digits": 2},
    {"symbol": "HKDKRW=X", "group": "rates", "ko": "홍콩 달러", "en": "Hong Kong dollar", "digits": 2},
    {"symbol": "TWDKRW=X", "group": "rates", "ko": "대만 달러", "en": "Taiwan dollar", "digits": 2},
    {"symbol": "THBKRW=X", "group": "rates", "ko": "태국 밧", "en": "Thai baht", "digits": 2},
    {"symbol": "^KS11", "group": "markets", "ko": "코스피", "en": "KOSPI", "digits": 2},
    {"symbol": "^KQ11", "group": "markets", "ko": "코스닥", "en": "KOSDAQ", "digits": 2},
    {"symbol": "^GSPC", "group": "markets", "ko": "S&P 500", "en": "S&P 500", "digits": 2},
    {"symbol": "^IXIC", "group": "markets", "ko": "나스닥", "en": "Nasdaq", "digits": 2},
    {"symbol": "^DJI", "group": "markets", "ko": "다우", "en": "Dow Jones", "digits": 2},
    {"symbol": "^N225", "group": "markets", "ko": "닛케이 225", "en": "Nikkei 225", "digits": 2},
    {"symbol": "000001.SS", "group": "markets", "ko": "상하이종합", "en": "Shanghai Comp.", "digits": 2},
    {"symbol": "^HSI", "group": "markets", "ko": "항셍", "en": "Hang Seng", "digits": 2},
    {"symbol": "GC=F", "group": "markets", "ko": "금 (달러/온스)", "en": "Gold ($/oz)", "digits": 1},
    {"symbol": "CL=F", "group": "markets", "ko": "WTI유 (달러)", "en": "WTI crude ($)", "digits": 2},
    {"symbol": "BTC-KRW", "group": "markets", "ko": "비트코인 (원)", "en": "Bitcoin (KRW)", "digits": 0}
  ]
};
