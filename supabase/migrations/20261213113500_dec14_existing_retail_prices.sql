-- 훈이네 12/13 저녁: 기존 등록 상품만 수정. 다른 소매몰 상태나 주문은 건드리지 않는다.
DO $update_existing$
DECLARE
  doc jsonb;
  updates jsonb := '{}'::jsonb;
  spec jsonb := $spec${
  "strawberry-3x5": {
    "set": {
      "price": 7900,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "soldout": false,
      "pickupOnly": false
    },
    "remove": [
      "stock",
      "pickup"
    ],
    "expected": {
      "grade": "home",
      "price": 7900,
      "stock": 0,
      "pickup": 7900,
      "soldout": false,
      "updatedAt": 1796990913014,
      "pickupOnly": false,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "stockRevision": "20261129-retail2"
    }
  },
  "strawberry-chungju-500-1211": {
    "set": {
      "price": 9900,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "soldout": false,
      "pickupOnly": false
    },
    "remove": [
      "pickup"
    ],
    "expected": {
      "price": 12800,
      "pickup": 9900,
      "soldout": false,
      "updatedAt": 1796990913014,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "stockRevision": "20261129-retail2"
    }
  },
  "strawberry-hongcheon-1dan-1210": {
    "set": {
      "price": 11800,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "soldout": false,
      "grade": "A"
    },
    "expected": {
      "price": 12800,
      "soldout": true,
      "updatedAt": 1796990913014,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "stockRevision": "20261129-retail2"
    }
  },
  "tangerine-seogwipo-s": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 11800,
      "soldout": false,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  },
  "tangerine-seogwipo-m": {
    "set": {
      "price": 12800,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    },
    "expected": {
      "price": 9900,
      "soldout": false,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  },
  "tangerine-high-brix-m-1207": {
    "set": {
      "price": 19800,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    },
    "expected": {
      "price": 16800,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  },
  "tangerine-dalgona-m-1211": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 19800,
      "pickup": 18800,
      "soldout": false,
      "updatedAt": 1796990913014,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "stockRevision": "20261129-retail2"
    }
  },
  "tangerine-gyullo-2l-1212": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 6900,
      "soldout": false,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  },
  "dried-persimmon-3pack-1210": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 9900,
      "pickupOnly": true,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2",
      "stockRevision": "20261129-retail2"
    }
  },
  "chestnut-1kg-1201": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 7000,
      "soldout": false,
      "pickupOnly": true,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  },
  "pomegranate": {
    "set": {
      "soldout": true
    },
    "expected": {
      "price": 5000,
      "soldout": false,
      "priceExplicit": true,
      "priceRevision": "20261129-retail2"
    }
  }
}$spec$::jsonb;
  entry record;
  olditem jsonb;
  newitem jsonb;
  stamp bigint := floor(extract(epoch FROM statement_timestamp()) * 1000);
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  FOR entry IN SELECT key, value FROM jsonb_each(spec) LOOP
    olditem := doc->'items'->entry.key;
    IF olditem IS DISTINCT FROM entry.value->'expected'
       AND NOT (entry.key = 'strawberry-chungju-500-1211' AND olditem = ((entry.value->'expected') - 'pickup')) THEN
      RAISE EXCEPTION 'Catalog item changed since owner-approved snapshot: %', entry.key;
    END IF;
    newitem := olditem - ARRAY(SELECT jsonb_array_elements_text(coalesce(entry.value->'remove','[]'::jsonb)));
    newitem := newitem || (entry.value->'set') || jsonb_build_object('updatedAt',stamp);
    updates := updates || jsonb_build_object(entry.key,newitem);
  END LOOP;
  UPDATE public.app_state
     SET value=jsonb_set(doc,'{items}',(doc->'items') || updates,false) || jsonb_build_object('updatedAt',stamp)
   WHERE key='retail_catalog';
END;
$update_existing$;
