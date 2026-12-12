-- 자동 생성: node tools/price-snapshot.mjs --write (2026-12-12T10:14:26.979Z)
-- 서버 가격표를 js/catalog.js · 손님 화면 CLEARANCE 와 맞춘다. 여러 번 실행해도 결과가 같다.
-- 바뀌는 것:
--   바뀜: aehobak
--   바뀜: apple-10kg
--   바뀜: apple-15
--   바뀜: banana-brand
--   새 상품 (서버 가격표에 없음): bokchoy-case-1204 {"price":18000}
--   바뀜: broccoli-local
--   바뀜: buchu
--   바뀜: cabbage-retail-deal
--   바뀜: cabbage-yang-1
--   새 상품 (서버 가격표에 없음): carrot-cn-case-1204 {"price":9900}
--   새 상품 (서버 가격표에 없음): cheongyang-1kg-1204 {"price":7500}
--   새 상품 (서버 가격표에 없음): daebong-a-4kg-1204 {"price":9900}
--   바뀜: daebong-gift
--   바뀜: daepa
--   바뀜: daepa-gwan-1130
--   새 상품 (서버 가격표에 없음): dried-persimmon-3pack-1210 {"price":9900}
--   새 상품 (서버 가격표에 없음): garlic-scapes-cn-1204 {"price":3500}
--   새 상품 (서버 가격표에 없음): green-bell-pepper-1kg-1204 {"price":8500}
--   바뀜: greenkiwi
--   새 상품 (서버 가격표에 없음): king-oyster-2kg-1204 {"price":12800}
--   바뀜: lettuce
--   새 상품 (서버 가격표에 없음): lettuce-case-1204 {"price":35000}
--   새 상품 (서버 가격표에 없음): mung-sprouts-4kg-1204 {"price":5500}
--   새 상품 (서버 가격표에 없음): napa-mini-case-1204 {"price":20000}
--   새 상품 (서버 가격표에 없음): onion-n1-15kg-1204 {"price":23800}
--   새 상품 (서버 가격표에 없음): paprika-red-1kg-1204 {"price":7500}
--   새 상품 (서버 가격표에 없음): paprika-red-case-1204 {"price":28000}
--   새 상품 (서버 가격표에 없음): paprika-yellow-1kg-1204 {"price":7500}
--   새 상품 (서버 가격표에 없음): paprika-yellow-case-1204 {"price":29000}
--   새 상품 (서버 가격표에 없음): peeled-garlic-1kg-1204 {"price":11800}
--   새 상품 (서버 가격표에 없음): red-cabbage-case-1204 {"price":20000}
--   새 상품 (서버 가격표에 없음): sprouts-curly-case-1204 {"price":3500}
--   새 상품 (서버 가격표에 없음): sprouts-straight-case-1204 {"price":3500}
--   바뀜: strawberry-3x4-2dan
--   바뀜: strawberry-3x5
--   새 상품 (서버 가격표에 없음): strawberry-chungju-4x6-1203 {"price":8500}
--   새 상품 (서버 가격표에 없음): strawberry-hadong-3x4-1204 {"price":9000}
--   바뀜: strawberry-schi-1kg
--   바뀜: strawberry-won-3x3x4
--   새 상품 (서버 가격표에 없음): tangerine-gyullo-s-1203 {"price":19800}
--   바뀜: tangerine-home-2l
--   바뀜: tangerine-seogwipo-m
--   바뀜: tangerine-seogwipo-s
--   새 상품 (서버 가격표에 없음): tomato-event-5kg-1204 {"price":19800}
--   새 상품 (서버 가격표에 없음): tomato-lee-5kg-1204 {"price":25000}
update retail_private.price_catalog
set sale_date = '2026-11-24'::date,
    price_revision = '20261129-retail2',
    products = products || $catalog$
{
 "aehobak": {
  "price": 1000,
  "supersede": {
   "was": [
    1000
   ],
   "price": 1500
  }
 },
 "altari": {
  "price": 9900,
  "endsOnSale": true
 },
 "apple": {
  "opts": [
   {
    "price": 9900
   },
   {
    "price": 25000
   },
   {
    "price": 35000,
    "startsOnSale": true
   }
  ],
  "endsOnSale": true
 },
 "apple-10kg": {
  "price": 25000
 },
 "apple-10kg-deal": {
  "price": 16800,
  "endsOnSale": true,
  "endsOnDate": "2026-11-26"
 },
 "apple-15": {
  "price": 9900
 },
 "apple-5kg-deal-1127": {
  "price": 9900,
  "endsOnDate": "2026-11-27"
 },
 "apple-a-10kg": {
  "price": 35000
 },
 "banana-brand": {
  "price": 2000
 },
 "banana-deal": {
  "price": 1000
 },
 "bansee": {
  "price": 6900
 },
 "bansee-25-deal-1127": {
  "price": 5000
 },
 "bansee-5kg-deal": {
  "price": 6900,
  "endsOnSale": true,
  "endsOnDate": "2026-11-26"
 },
 "blueberry": {
  "price": 9900,
  "endsOnSale": true
 },
 "blueberry-chile": {
  "price": 5000
 },
 "bokchoy-case-1204": {
  "price": 18000
 },
 "broccoli-local": {
  "price": 1000
 },
 "buchu": {
  "price": 6000
 },
 "byeongma": {
  "price": 3000,
  "startsOnSale": true
 },
 "cabbage": {
  "price": 7900,
  "endsOnSale": true
 },
 "cabbage-retail-deal": {
  "price": 9900
 },
 "cabbage-yang-1": {
  "price": 7900
 },
 "carrot": {
  "price": 3500
 },
 "carrot-1kg-1202": {
  "price": 2000
 },
 "carrot-cn-case-1204": {
  "price": 9900
 },
 "chamsari-domestic-sprouts-300g": {
  "price": 1800
 },
 "chamsari-mung-sprouts-400g": {
  "price": 1700
 },
 "chamsari-sprouts-300g": {
  "price": 1000
 },
 "cheonggat": {
  "price": 3000
 },
 "cheongyang": {
  "price": 2000
 },
 "cheongyang-1kg-1204": {
  "price": 7500
 },
 "chestnut-1kg-1201": {
  "price": 7000
 },
 "daebong-15": {
  "price": 9900,
  "endsOnSale": true
 },
 "daebong-a-4kg-1204": {
  "price": 9900
 },
 "daebong-gift": {
  "price": 7900,
  "supersede": {
   "was": [
    15000,
    12800
   ],
   "price": 9900
  }
 },
 "daepa": {
  "price": 1000,
  "supersede": {
   "was": [
    1000
   ],
   "price": 2000
  }
 },
 "daepa-gwan-1130": {
  "price": 7900
 },
 "danhobak": {
  "price": 1000
 },
 "dotori-muk-400g": {
  "price": 1300
 },
 "dragonfruit-white-4-1127": {
  "price": 9900
 },
 "dried-persimmon-3pack-1210": {
  "price": 9900
 },
 "egg-king": {
  "price": 6000
 },
 "egg-king-30": {
  "price": 6000
 },
 "egg-large-20261125": {
  "price": 5000,
  "startsOnSale": true
 },
 "egg-xl": {
  "price": 6000,
  "endsOnSale": true
 },
 "egg-xl-20261125": {
  "price": 6000,
  "startsOnSale": true
 },
 "eggplant": {
  "price": 2000
 },
 "emperor": {
  "price": 35000
 },
 "enoki-3": {
  "price": 1000
 },
 "fig": {
  "price": 5900,
  "endsOnSale": true
 },
 "fig-a": {
  "price": 9900,
  "endsOnSale": true
 },
 "gangneung-chodang-soft-tofu-400g": {
  "price": 1800
 },
 "gangneung-chodang-tofu-550g": {
  "price": 2700
 },
 "gangneung-simhae-tofu-550g": {
  "price": 2300
 },
 "gangneung-simhae-tofu-900g": {
  "price": 2900
 },
 "gangneung-soft-tofu-350g": {
  "price": 600
 },
 "gangneung-tofu-300g": {
  "price": 1000
 },
 "gangneung-tofu-850g": {
  "price": 2700
 },
 "gangneung-tofu-domestic-300g": {
  "price": 2900
 },
 "garlic-scapes-cn-1204": {
  "price": 3500
 },
 "goldkiwi-local-12": {
  "price": 9900
 },
 "goldkiwi-local-5kg": {
  "price": 25000
 },
 "green-bell-pepper-1kg-1204": {
  "price": 8500
 },
 "greenkiwi": {
  "price": 9900
 },
 "haechunsu-tofu-1kg": {
  "price": 2900
 },
 "haechunsu-tofu-3kg": {
  "price": 6500
 },
 "hongmaehyang-3kg": {
  "price": 18000
 },
 "hongmaehyang-pack": {
  "price": 8000
 },
 "hwanggeumhyang": {
  "price": 12800
 },
 "jjokpa": {
  "price": 2000,
  "supersede": {
   "was": [
    3000
   ],
   "price": 2000
  }
 },
 "king-oyster": {
  "price": 2000
 },
 "king-oyster-2kg-1204": {
  "price": 12800
 },
 "kkwari": {
  "price": 2000
 },
 "kohlrabi-jeju": {
  "price": 1000
 },
 "kong-sari-sprouts-600g": {
  "price": 1800
 },
 "lemon-115": {
  "price": 45000
 },
 "lettuce": {
  "price": 3000
 },
 "lettuce-case-1204": {
  "price": 35000
 },
 "mango": {
  "price": 9900
 },
 "mu": {
  "price": 2500,
  "supersede": {
   "was": [
    2000
   ],
   "price": 2500
  }
 },
 "mung-sprouts-4kg-1204": {
  "price": 5500
 },
 "napa-mini": {
  "price": 2000
 },
 "napa-mini-case-1204": {
  "price": 20000
 },
 "newstein": {
  "price": 5000
 },
 "onion": {
  "price": 3980
 },
 "onion-n1-15kg-1204": {
  "price": 23800
 },
 "orange": {
  "price": 9900
 },
 "oyster-mushroom": {
  "price": 1500
 },
 "paprika": {
  "price": 2980
 },
 "paprika-red-1kg-1204": {
  "price": 7500
 },
 "paprika-red-case-1204": {
  "price": 28000
 },
 "paprika-yellow-1kg-1204": {
  "price": 7500
 },
 "paprika-yellow-case-1204": {
  "price": 29000
 },
 "peeled-garlic-1kg-1204": {
  "price": 11800
 },
 "perilla": {
  "price": 1500
 },
 "persimmon": {
  "price": 7900
 },
 "persimmon-10kg-1202": {
  "price": 12800
 },
 "persimmon-5dai-deal": {
  "price": 15000,
  "endsOnSale": true,
  "endsOnDate": "2026-11-26"
 },
 "pineapple": {
  "price": 7500
 },
 "pineapple-deal": {
  "price": 5000
 },
 "pomegranate": {
  "price": 5000
 },
 "potato": {
  "price": 3000
 },
 "red-cabbage-case-1204": {
  "price": 20000
 },
 "sangchu": {
  "price": 2000
 },
 "sangchu-2kg-1202": {
  "price": 15000
 },
 "seasoned-soup-sprouts-340g": {
  "price": 1600
 },
 "seaweed-stem": {
  "price": 1500
 },
 "shine": {
  "opts": [
   {
    "price": 7900
   },
   {
    "price": 20000
   },
   {
    "price": 20000
   }
  ]
 },
 "shine-2kg-3": {
  "price": 9000
 },
 "shine-3kg-4": {
  "price": 16800
 },
 "shine-3kg-7": {
  "price": 9900
 },
 "singobae-10": {
  "price": 5000
 },
 "spinach": {
  "price": 5000
 },
 "sprouts-curly-case-1204": {
  "price": 3500
 },
 "sprouts-straight-case-1204": {
  "price": 3500
 },
 "ssukgat-4kg-1202": {
  "price": 15000
 },
 "stevia-peach-3": {
  "price": 9900
 },
 "strawberry-3x4": {
  "price": 11800,
  "endsOnSale": true
 },
 "strawberry-3x4-2dan": {
  "price": 8500,
  "supersede": {
   "was": [
    9900,
    11800,
    12800,
    13800
   ],
   "price": 9000
  }
 },
 "strawberry-3x4-a": {
  "price": 14800,
  "endsOnSale": true
 },
 "strawberry-3x4-n": {
  "price": 9900,
  "endsOnSale": true
 },
 "strawberry-3x5": {
  "price": 7900,
  "supersede": {
   "was": [
    9900,
    11800
   ],
   "price": 8500
  }
 },
 "strawberry-4x5": {
  "price": 6900,
  "supersede": {
   "was": [
    7900,
    8500,
    13800
   ],
   "price": 6900
  }
 },
 "strawberry-box-20261125": {
  "price": 40000,
  "endsOnSale": true
 },
 "strawberry-chungju-4x6-1203": {
  "price": 8500
 },
 "strawberry-hadong-3x4-1204": {
  "price": 9000
 },
 "strawberry-kings": {
  "price": 16800,
  "endsOnSale": true
 },
 "strawberry-schi-1kg": {
  "price": 18800,
  "supersede": {
   "was": [
    22800,
    23800,
    24800,
    21800
   ],
   "price": 22800
  }
 },
 "strawberry-schi-1kg-clearance-1202": {
  "price": 15000
 },
 "strawberry-won-3x3x4": {
  "price": 7500
 },
 "strawberry-won-3x4x5": {
  "price": 13800,
  "endsOnSale": true
 },
 "sweetpotato-kkulbam-10kg": {
  "price": 7900,
  "endsOnSale": true
 },
 "tangerine": {
  "opts": [
   {
    "price": 20000
   },
   {
    "price": 30000
   },
   {
    "price": 12800
   },
   {
    "price": 15000
   }
  ],
  "endsOnSale": true
 },
 "tangerine-dalgona": {
  "price": 18800
 },
 "tangerine-gyullo-5kg": {
  "price": 19800
 },
 "tangerine-gyullo-s-1203": {
  "price": 19800
 },
 "tangerine-haesol-ozbe-s": {
  "price": 36000
 },
 "tangerine-home-2l": {
  "price": 7900
 },
 "tangerine-home-l": {
  "price": 9900
 },
 "tangerine-seogwipo-m": {
  "price": 9900,
  "startsOnSale": true
 },
 "tangerine-seogwipo-s": {
  "price": 12800,
  "supersede": {
   "was": [
    18800
   ],
   "price": 16800
  }
 },
 "tangerine-small": {
  "price": 15000,
  "startsOnSale": true
 },
 "tangerine-wimi-m": {
  "price": 16800
 },
 "tomato": {
  "price": 25000,
  "supersede": {
   "was": [
    15000
   ],
   "price": 25000
  }
 },
 "tomato-5kg-23-home": {
  "price": 7900
 },
 "tomato-event-5kg-1204": {
  "price": 19800
 },
 "tomato-lee-5kg-1204": {
  "price": 25000
 },
 "tomato-retail-23": {
  "price": 6900,
  "endsOnDate": "2026-11-26"
 },
 "watermelon-55": {
  "price": 15000
 },
 "watermelon-65": {
  "price": 18000
 },
 "watermelon-b": {
  "price": 9900
 }
}
$catalog$::jsonb
where singleton;
