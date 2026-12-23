/**
 * What the program can show, in one place for both sides: the pages import this file, and
 * src-tauri/core compiles it in and reads everything after "export default " as JSON. So
 * below that line it must stay plain JSON: double quotes, no comments, no trailing commas.
 *
 *   areas    the cards; "news" ones are filled from the sites, "info" ones have a reader each
 *   sites    for each area a site covers: which reader understands its pages, and their
 *            addresses. {edition} becomes the edition of the language in use
 *   cities   the places weather can be shown for
 *   markets  Yahoo Finance symbols; "times" multiplies the price
 *
 * A new host must also go into SITES of src-tauri/core/src/fetch.rs.
 */
export default {
  "areas": [
    {"id":"date","kind":"info","icon":"date"},
    {"id":"weather","kind":"info","icon":"weather"},
    {"id":"top","kind":"news","icon":"top"},
    {"id":"rank","kind":"news","icon":"rank"},
    {"id":"politics","kind":"news","icon":"politics"},
    {"id":"economy","kind":"news","icon":"economy"},
    {"id":"society","kind":"news","icon":"society"},
    {"id":"world","kind":"news","icon":"world"},
    {"id":"culture","kind":"news","icon":"culture"},
    {"id":"tech","kind":"news","icon":"tech"},
    {"id":"sports","kind":"news","icon":"sports"},
    {"id":"entertainment","kind":"news","icon":"entertainment"},
    {"id":"trends","kind":"info","icon":"trends"},
    {"id":"markets","kind":"info","icon":"markets"},
    {"id":"books","kind":"info","icon":"books"},
    {"id":"history","kind":"info","icon":"history"}
  ],
  "sites": [
    {
      "id": "naver", "name": {"ko":"네이버","en":"Naver"}, "color": "#03c75a", "home": "https://news.naver.com/",
      "areas": {
        "top": {"read":"naverHome","urls":["https://news.naver.com/"]},
        "rank": {"read":"naverRank","urls":["https://news.naver.com/main/ranking/popularDay.naver"]},
        "politics": {"read":"naverSection","urls":["https://news.naver.com/section/100"]},
        "economy": {"read":"naverSection","urls":["https://news.naver.com/section/101"]},
        "society": {"read":"naverSection","urls":["https://news.naver.com/section/102"]},
        "culture": {"read":"naverSection","urls":["https://news.naver.com/section/103"]},
        "world": {"read":"naverSection","urls":["https://news.naver.com/section/104"]},
        "tech": {"read":"naverSection","urls":["https://news.naver.com/section/105"]},
        "sports": {"read":"naverSports","urls":["https://api-gw.sports.naver.com/news/articles/kbaseball?sort=latest&page=1&pageSize=10","https://api-gw.sports.naver.com/news/articles/wfootball?sort=latest&page=1&pageSize=10","https://api-gw.sports.naver.com/news/articles/general?sort=latest&page=1&pageSize=10"]},
        "entertainment": {"read":"naverStars","urls":["https://api-gw.entertain.naver.com/ranking/most-viewed"]}
      }
    },
    {
      "id": "daum", "name": {"ko":"다음","en":"Daum"}, "color": "#3b82f6", "home": "https://news.daum.net/",
      "areas": {
        "top": {"read":"daum","urls":["https://news.daum.net/"]},
        "politics": {"read":"daum","urls":["https://news.daum.net/politics"]},
        "economy": {"read":"daum","urls":["https://news.daum.net/economy"]},
        "society": {"read":"daum","urls":["https://news.daum.net/society"]},
        "world": {"read":"daum","urls":["https://news.daum.net/world"]},
        "culture": {"read":"daum","urls":["https://news.daum.net/culture"]},
        "tech": {"read":"daum","urls":["https://news.daum.net/tech"]},
        "entertainment": {"read":"daum","urls":["https://entertain.daum.net/"]}
      }
    },
    {
      "id": "google", "name": {"ko":"구글 뉴스","en":"Google News"}, "color": "#ea4335", "home": "https://news.google.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://news.google.com/rss?{edition}"]},
        "politics": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/NATION?{edition}"]},
        "economy": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/BUSINESS?{edition}"]},
        "world": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/WORLD?{edition}"]},
        "tech": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?{edition}"]},
        "sports": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/SPORTS?{edition}"]},
        "entertainment": {"read":"rss","urls":["https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?{edition}"]}
      }
    },
    {
      "id": "nate", "name": {"ko":"네이트","en":"Nate"}, "color": "#e4002b", "home": "https://news.nate.com/",
      "areas": {
        "rank": {"read":"nate","urls":["https://news.nate.com/rank/interest?sc=all"]},
        "sports": {"read":"nate","urls":["https://news.nate.com/rank/interest?sc=spo"]},
        "entertainment": {"read":"nate","urls":["https://news.nate.com/rank/interest?sc=ent"]}
      }
    },
    {
      "id": "yna", "name": {"ko":"연합뉴스","en":"Yonhap"}, "color": "#0a4da2", "home": "https://www.yna.co.kr/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.yna.co.kr/rss/news.xml"]},
        "politics": {"read":"rss","urls":["https://www.yna.co.kr/rss/politics.xml"]},
        "economy": {"read":"rss","urls":["https://www.yna.co.kr/rss/economy.xml"]},
        "society": {"read":"rss","urls":["https://www.yna.co.kr/rss/society.xml"]},
        "world": {"read":"rss","urls":["https://www.yna.co.kr/rss/international.xml"]},
        "culture": {"read":"rss","urls":["https://www.yna.co.kr/rss/culture.xml"]},
        "sports": {"read":"rss","urls":["https://www.yna.co.kr/rss/sports.xml"]},
        "entertainment": {"read":"rss","urls":["https://www.yna.co.kr/rss/entertainment.xml"]}
      }
    },
    {
      "id": "sbs", "name": {"ko":"SBS","en":"SBS"}, "color": "#2b6cff", "home": "https://news.sbs.co.kr/",
      "areas": {
        "top": {"read":"rss","urls":["https://news.sbs.co.kr/news/headlineRssFeed.do?plink=RSSREADER"]},
        "politics": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER"]},
        "economy": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=02&plink=RSSREADER"]},
        "society": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=03&plink=RSSREADER"]},
        "world": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=07&plink=RSSREADER"]},
        "culture": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=08&plink=RSSREADER"]},
        "sports": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=09&plink=RSSREADER"]},
        "entertainment": {"read":"rss","urls":["https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=14&plink=RSSREADER"]}
      }
    },
    {
      "id": "jtbc", "name": {"ko":"JTBC","en":"JTBC"}, "color": "#7b3fe4", "home": "https://news.jtbc.co.kr/",
      "areas": {
        "politics": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/politics"]},
        "economy": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/economy"]},
        "society": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/society"]},
        "world": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/international"]},
        "culture": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/culture"]},
        "sports": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/sports"]},
        "entertainment": {"read":"rss","urls":["https://news-ex.jtbc.co.kr/v1/get/rss/section/entertainment"]}
      }
    },
    {
      "id": "chosun", "name": {"ko":"조선일보","en":"Chosun Ilbo"}, "color": "#c1272d", "home": "https://www.chosun.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml"]},
        "politics": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/politics/?outputType=xml"]},
        "economy": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/economy/?outputType=xml"]},
        "society": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/national/?outputType=xml"]},
        "world": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/international/?outputType=xml"]},
        "culture": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/culture-life/?outputType=xml"]},
        "sports": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/sports/?outputType=xml"]},
        "entertainment": {"read":"rss","urls":["https://www.chosun.com/arc/outboundfeeds/rss/category/entertainments/?outputType=xml"]}
      }
    },
    {
      "id": "donga", "name": {"ko":"동아일보","en":"Dong-A Ilbo"}, "color": "#0b7a4b", "home": "https://www.donga.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://rss.donga.com/total.xml"]},
        "politics": {"read":"rss","urls":["https://rss.donga.com/politics.xml"]},
        "economy": {"read":"rss","urls":["https://rss.donga.com/economy.xml"]},
        "society": {"read":"rss","urls":["https://rss.donga.com/national.xml"]},
        "world": {"read":"rss","urls":["https://rss.donga.com/international.xml"]},
        "culture": {"read":"rss","urls":["https://rss.donga.com/culture.xml"]},
        "tech": {"read":"rss","urls":["https://rss.donga.com/science.xml"]},
        "sports": {"read":"rss","urls":["https://rss.donga.com/sports.xml"]},
        "entertainment": {"read":"rss","urls":["https://rss.donga.com/entertainment.xml"]}
      }
    },
    {
      "id": "hani", "name": {"ko":"한겨레","en":"Hankyoreh"}, "color": "#16a085", "home": "https://www.hani.co.kr/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.hani.co.kr/rss/"]},
        "politics": {"read":"rss","urls":["https://www.hani.co.kr/rss/politics"]},
        "economy": {"read":"rss","urls":["https://www.hani.co.kr/rss/economy"]},
        "society": {"read":"rss","urls":["https://www.hani.co.kr/rss/society"]},
        "world": {"read":"rss","urls":["https://www.hani.co.kr/rss/international"]},
        "culture": {"read":"rss","urls":["https://www.hani.co.kr/rss/culture"]},
        "tech": {"read":"rss","urls":["https://www.hani.co.kr/rss/science"]},
        "sports": {"read":"rss","urls":["https://www.hani.co.kr/rss/sports"]}
      }
    },
    {
      "id": "khan", "name": {"ko":"경향신문","en":"Kyunghyang"}, "color": "#e67e22", "home": "https://www.khan.co.kr/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/total_news.xml"]},
        "politics": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/politic_news.xml"]},
        "economy": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/economy_news.xml"]},
        "society": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/society_news.xml"]},
        "world": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/kh_world.xml"]},
        "culture": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/culture_news.xml"]},
        "tech": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/science_news.xml"]},
        "sports": {"read":"rss","urls":["https://www.khan.co.kr/rss/rssdata/kh_sports.xml"]}
      }
    },
    {
      "id": "mk", "name": {"ko":"매일경제","en":"Maeil Business"}, "color": "#f39200", "home": "https://www.mk.co.kr/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.mk.co.kr/rss/30000001/"]},
        "politics": {"read":"rss","urls":["https://www.mk.co.kr/rss/30200030/"]},
        "economy": {"read":"rss","urls":["https://www.mk.co.kr/rss/30100041/"]},
        "society": {"read":"rss","urls":["https://www.mk.co.kr/rss/50400012/"]},
        "world": {"read":"rss","urls":["https://www.mk.co.kr/rss/30300018/"]},
        "culture": {"read":"rss","urls":["https://www.mk.co.kr/rss/30000023/"]},
        "sports": {"read":"rss","urls":["https://www.mk.co.kr/rss/71000001/"]}
      }
    },
    {
      "id": "hankyung", "name": {"ko":"한국경제","en":"Korea Economic"}, "color": "#1d3f8f", "home": "https://www.hankyung.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://www.hankyung.com/feed/all-news"]},
        "politics": {"read":"rss","urls":["https://www.hankyung.com/feed/politics"]},
        "economy": {"read":"rss","urls":["https://www.hankyung.com/feed/economy"]},
        "society": {"read":"rss","urls":["https://www.hankyung.com/feed/society"]},
        "world": {"read":"rss","urls":["https://www.hankyung.com/feed/international"]},
        "culture": {"read":"rss","urls":["https://www.hankyung.com/feed/life"]},
        "tech": {"read":"rss","urls":["https://www.hankyung.com/feed/it"]},
        "sports": {"read":"rss","urls":["https://www.hankyung.com/feed/sports"]},
        "entertainment": {"read":"rss","urls":["https://www.hankyung.com/feed/entertainment"]}
      }
    },
    {
      "id": "etnews", "name": {"ko":"전자신문","en":"ETNews"}, "color": "#0099d8", "home": "https://www.etnews.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://rss.etnews.com/Section901.xml"]},
        "tech": {"read":"rss","urls":["https://rss.etnews.com/04.xml","https://rss.etnews.com/03.xml"]}
      }
    },
    {
      "id": "zdnet", "name": {"ko":"지디넷코리아","en":"ZDNet Korea"}, "color": "#b5121b", "home": "https://zdnet.co.kr/",
      "areas": {
        "tech": {"read":"rss","urls":["https://feeds.feedburner.com/zdkorea"]}
      }
    },
    {
      "id": "bbc", "name": {"ko":"BBC","en":"BBC"}, "color": "#b80000", "home": "https://www.bbc.com/news",
      "areas": {
        "top": {"read":"rss","urls":["https://feeds.bbci.co.uk/news/rss.xml"]},
        "economy": {"read":"rss","urls":["https://feeds.bbci.co.uk/news/business/rss.xml"]},
        "world": {"read":"rss","urls":["https://feeds.bbci.co.uk/news/world/rss.xml"]},
        "culture": {"read":"rss","urls":["https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml"]},
        "tech": {"read":"rss","urls":["https://feeds.bbci.co.uk/news/technology/rss.xml"]},
        "sports": {"read":"rss","urls":["https://feeds.bbci.co.uk/sport/rss.xml"]}
      }
    },
    {
      "id": "nyt", "name": {"ko":"뉴욕타임스","en":"New York Times"}, "color": "#555f6b", "home": "https://www.nytimes.com/",
      "areas": {
        "top": {"read":"rss","urls":["https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml"]},
        "economy": {"read":"rss","urls":["https://rss.nytimes.com/services/xml/rss/nyt/Business.xml"]},
        "world": {"read":"rss","urls":["https://rss.nytimes.com/services/xml/rss/nyt/World.xml"]},
        "culture": {"read":"rss","urls":["https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml"]},
        "tech": {"read":"rss","urls":["https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml"]}
      }
    }
  ],
  "cities": [
    {"id":"seoul","ko":"서울","en":"Seoul","lat":37.57,"lon":126.98},
    {"id":"incheon","ko":"인천","en":"Incheon","lat":37.46,"lon":126.71},
    {"id":"suwon","ko":"수원","en":"Suwon","lat":37.26,"lon":127.03},
    {"id":"chuncheon","ko":"춘천","en":"Chuncheon","lat":37.88,"lon":127.73},
    {"id":"gangneung","ko":"강릉","en":"Gangneung","lat":37.75,"lon":128.88},
    {"id":"cheongju","ko":"청주","en":"Cheongju","lat":36.64,"lon":127.49},
    {"id":"daejeon","ko":"대전","en":"Daejeon","lat":36.35,"lon":127.38},
    {"id":"sejong","ko":"세종","en":"Sejong","lat":36.48,"lon":127.29},
    {"id":"jeonju","ko":"전주","en":"Jeonju","lat":35.82,"lon":127.15},
    {"id":"gwangju","ko":"광주","en":"Gwangju","lat":35.16,"lon":126.85},
    {"id":"daegu","ko":"대구","en":"Daegu","lat":35.87,"lon":128.6},
    {"id":"pohang","ko":"포항","en":"Pohang","lat":36.02,"lon":129.34},
    {"id":"ulsan","ko":"울산","en":"Ulsan","lat":35.54,"lon":129.31},
    {"id":"changwon","ko":"창원","en":"Changwon","lat":35.23,"lon":128.68},
    {"id":"busan","ko":"부산","en":"Busan","lat":35.18,"lon":129.08},
    {"id":"jeju","ko":"제주","en":"Jeju","lat":33.5,"lon":126.53},
    {"id":"tokyo","ko":"도쿄","en":"Tokyo","lat":35.68,"lon":139.69},
    {"id":"beijing","ko":"베이징","en":"Beijing","lat":39.9,"lon":116.4},
    {"id":"singapore","ko":"싱가포르","en":"Singapore","lat":1.35,"lon":103.82},
    {"id":"london","ko":"런던","en":"London","lat":51.51,"lon":-0.13},
    {"id":"paris","ko":"파리","en":"Paris","lat":48.85,"lon":2.35},
    {"id":"newyork","ko":"뉴욕","en":"New York","lat":40.71,"lon":-74.01},
    {"id":"losangeles","ko":"로스앤젤레스","en":"Los Angeles","lat":34.05,"lon":-118.24}
  ],
  "markets": [
    {"symbol":"^KS11","ko":"코스피","en":"KOSPI","digits":2},
    {"symbol":"^KQ11","ko":"코스닥","en":"KOSDAQ","digits":2},
    {"symbol":"^GSPC","ko":"S&P 500","en":"S&P 500","digits":2},
    {"symbol":"^IXIC","ko":"나스닥","en":"Nasdaq","digits":2},
    {"symbol":"^DJI","ko":"다우","en":"Dow Jones","digits":2},
    {"symbol":"^N225","ko":"닛케이 225","en":"Nikkei 225","digits":2},
    {"symbol":"KRW=X","ko":"원/달러","en":"USD/KRW","digits":2},
    {"symbol":"JPYKRW=X","ko":"원/100엔","en":"100 JPY/KRW","digits":2,"times":100},
    {"symbol":"EURKRW=X","ko":"원/유로","en":"EUR/KRW","digits":2},
    {"symbol":"CNYKRW=X","ko":"원/위안","en":"CNY/KRW","digits":2},
    {"symbol":"GC=F","ko":"금 (달러/온스)","en":"Gold ($/oz)","digits":1},
    {"symbol":"CL=F","ko":"WTI유 (달러)","en":"WTI crude ($)","digits":2},
    {"symbol":"BTC-KRW","ko":"비트코인 (원)","en":"Bitcoin (KRW)","digits":0}
  ]
};
