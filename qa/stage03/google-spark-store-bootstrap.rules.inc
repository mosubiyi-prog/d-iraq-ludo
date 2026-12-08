    // First enrollment may create empty companions in existing stores.
    // An old registry or account cannot enter this rule or reset assets.
    function sparkStoreEmptyInventory(uid) {
      return {'format':1,'uid':uid,'revision':1,'complete':true,
        'frames':[],'idGifts':[],'diamondGifts':[]};
    }
    function sparkStoreNewPublic(uid,publicId) {
      return ordinaryEmptyHomeEnrollment(uid)
        && publicId == getAfter(/databases/$(database)/documents/deda_google_original_ids/$(uid)).data.publicId;
    }
    match /deda_lab_uid_authority/{uid} {
      match /inventorySources/{id} {
        allow create: if id == 'current' && ordinaryEmptyHomeEnrollment(uid)
          && request.resource.data == sparkStoreEmptyInventory(uid);
      }
      match /inventoryHistory/{id} {
        allow create: if id == '1' && ordinaryEmptyHomeEnrollment(uid)
          && request.resource.data == sparkStoreEmptyInventory(uid);
      }
    }
    match /deda_native_account_cosmetics/{publicId} {
      allow create: if request.auth != null && sparkStoreNewPublic(request.auth.uid,publicId)
        && request.resource.data == {'originalId':publicId,'ownedFrames':[],'pendingFrames':[]};
    }
    match /deda_diamond_gift_balances/{publicId} {
      allow create: if request.auth != null && sparkStoreNewPublic(request.auth.uid,publicId)
        && request.resource.data == {'publicId':publicId,'ownerUid':request.auth.uid,'balance':0,
          'createdAt':request.time,'updatedAt':request.time};
    }
