'use strict';
// Protected projections and isolated trusted demo candidates; no production or client authority.
// Source fixtures are synthetic and written only by a trusted emulator context.
const {isDeepStrictEqual:equal}=require('node:util');
const {existsSync}=require('node:fs');
const local=existsSync(__dirname+'/reconcile-core.cjs');
const archive=local?'./':'../../tools/app_stability/progress_archive/';
const core=require(archive+'reconcile-core.cjs');
const {LAB_UID,account,parseState}=core;
const {frames}=require(archive+'purchase-frames.cjs');
const {weekStart,plan,WEEK_MS,ORIGIN}=require(local?'./deda_weekly_direct_prize_plan.js':'../../functions/deda_weekly_direct_prize_plan.js');
const fail=code=>{throw Object.assign(Error(code),{code})};
const requireThat=(ok,code)=>{if(!ok)fail(code)};
function exact(v,keys){
  requireThat(v&&typeof v==='object'&&!Array.isArray(v)&&
    Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),'ownership-schema');
}
const stamp=v=>Number.isSafeInteger(v)&&v>0;
const alias=v=>typeof v==='string'&&/^@DEDA-[A-Z0-9]{4,12}$/.test(v);
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function unique(rows,field,max,parse){
  requireThat(Array.isArray(rows)&&rows.length<=max,'ownership-source-incomplete');
  const seen=new Set();
  return rows.map(row=>{
    const p=parse(row);
    requireThat(!seen.has(p[field]),'duplicate-ownership-source');
    seen.add(p[field]);return p;
  }).sort((a,b)=>a[field]<b[field]?-1:a[field]>b[field]?1:0);
}
function parse(source,uid,scope='lab-uid'){
  account(uid,scope);
  exact(source,['format','uid','revision','complete','frames','idGifts','diamondGifts']);
  requireThat(source.format===1&&source.uid===uid&&source.complete===true&&
    Number.isSafeInteger(source.revision)&&source.revision>0,'ownership-source-incomplete');
  const frameRows=unique(source.frames,'frameId',frames.length,row=>{
    exact(row,['frameId','receipt','ownership']);
    const {frameId,receipt:r,ownership:o}=row;
    requireThat(frames.includes(frameId),'unknown-paid-frame');
    exact(r,['uid','frameId','kind','cost','createdMs']);
    exact(o,['uid','frameId','receiptId','createdMs']);
    requireThat(r.uid===uid&&o.uid===uid&&r.frameId===frameId&&o.frameId===frameId&&
      r.kind==='lab_frame'&&r.cost===1000&&o.receiptId===uid+'_'+frameId&&
      stamp(r.createdMs)&&r.createdMs===o.createdMs,'frame-proof-mismatch');
    return {frameId,receipt:{...r},ownership:{...o}};
  });
  const idGifts=unique(source.idGifts,'identifier',200,row=>{
    exact(row,['identifier','grant','acceptance']);
    const {identifier,grant:g,acceptance:a}=row;
    exact(g,['uid','identifier','group','baseColor','kind','grantedMs']);
    requireThat(alias(identifier)&&g.uid===uid&&g.identifier===identifier&&
      ['001','002'].includes(g.group)&&['gold','diamond','royal','pink'].includes(g.baseColor)&&
      g.kind==='gifted'&&stamp(g.grantedMs),'id-grant-mismatch');
    if(a!==null){
      exact(a,['uid','identifier','group','receivedMs']);
      requireThat(a.uid===uid&&a.identifier===identifier&&a.group===g.group&&
        stamp(a.receivedMs)&&a.receivedMs>=g.grantedMs,'id-acceptance-mismatch');
    }
    return {identifier,grant:{...g},acceptance:a===null?null:{...a}};
  });
  const diamondGifts=unique(source.diamondGifts,'giftId',200,row=>{
    exact(row,['giftId','uid','sourceType','weekId','amount','status','createdMs','receivedMs']);
    requireThat(key(row.giftId)&&row.uid===uid&&['admin','weekly_league'].includes(row.sourceType)&&
      Number.isSafeInteger(row.amount)&&row.amount>=1&&row.amount<=1000000&&
      stamp(row.createdMs)&&['pending','received'].includes(row.status)&&
      (row.status==='pending'?row.receivedMs===null:stamp(row.receivedMs)&&row.receivedMs>=row.createdMs),
      'diamond-gift-mismatch');
    if(row.sourceType==='weekly_league'){
      requireThat(row.giftId==='deda-weekly-'+row.weekId+'-'+uid&&
        row.createdMs>=weekStart(row.weekId)+7*24*60*60*1000,'weekly-gift-proof-mismatch');
    }else requireThat(row.weekId===null,'unexpected-week');
    return {...row};
  });
  // Historical grants are not active alias selection; received gifts are NOT balances.
  return {format:1,uid,revision:source.revision,complete:true,frames:frameRows,idGifts,diamondGifts};
}
function preserve(old,next){
  const retain=(rows,newRows,field,valid)=>{
    const lookup=new Map(newRows.map(r=>[r[field],r]));
    for(const row of rows)requireThat(lookup.has(row[field])&&valid(row,lookup.get(row[field])),'ownership-history-regression');
  };
  retain(old.frames,next.frames,'frameId',equal);
  retain(old.idGifts,next.idGifts,'identifier',(a,b)=>equal(a.grant,b.grant)&&
    (a.acceptance===null||equal(a.acceptance,b.acceptance)));
  retain(old.diamondGifts,next.diamondGifts,'giftId',(a,b)=>{
    const {status:as,receivedMs:ar,...ax}=a,{status:bs,receivedMs:br,...bx}=b;
    return equal(ax,bx)&&(as==='pending'||(bs==='received'&&ar===br));
  });
}
async function project({store,uid}){
  return projectRevision({store,uid,sourceName:'inventorySources',viewName:'inventory',
    historyName:'inventoryHistory',parseView:parse,preserveView:preserve});
}
async function projectRevision({store,uid,sourceName,viewName,historyName,parseView,preserveView,checkSource}){

  requireThat(/^127\.0\.0\.1:[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')&&
    process.env.GCLOUD_PROJECT==='demo-deda-stage03-uid','ownership-emulator-only');
  account(uid,'lab-uid');
  const base='deda_lab_uid_authority/'+uid,view=base+'/'+viewName+'/current';
  return store.runTransaction(async tx=>{
    const raw=await tx.get(base+'/'+sourceName+'/current');
    requireThat(raw!==null,'ownership-source-missing');
    const next=parseView(raw,uid);
    if(checkSource)await checkSource(tx,base,next);
    const prevRaw=await tx.get(view);
    const old=prevRaw===null?null:parseView(prevRaw,uid);
    const history=base+'/'+historyName+'/'+String(next.revision);
    const receipt=await tx.get(history);
    if(old!==null&&next.revision===old.revision){
      requireThat(equal(next,old)&&equal(receipt,next),'ownership-revision-conflict');
      return {replayed:true,view:old};
    }
    requireThat(next.revision===(old?.revision??0)+1&&receipt===null,'ownership-revision-conflict');
    if(old!==null)preserveView(old,next);
    tx.set(view,next);tx.set(history,next);
    return {replayed:false,view:next};
  });
}
// Account continuity projection in the SAME protected UID tree.
// Synthetic, trusted emulator records only; never treats this as an issuer.
const taskIds=new Set(['share_personal_location','open_map','share_registered_place',
  'open_saved_place','open_received_place','review_added_place','traffic_skills','long_trip']);
const original=v=>typeof v==='string'&&/^@DEDA-[A-Z0-9]{6}$/.test(v);
const name=v=>typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=96&&!/[<>\x00-\x1f]/.test(v);
const member=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{6,128}$/.test(v);
function realDay(v){
  if(typeof v!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(v))return false;
  const ms=Date.parse(v+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===v;
}
function baghdadDay(ms){return new Date(ms+3*3600000).toISOString().slice(0,10)}
function parseAccount(raw,uid,scope='lab-uid'){
  account(uid,scope);
  exact(raw,['format','uid','revision','complete','profile','friends','tasks','league']);
  requireThat(raw.format===1&&raw.uid===uid&&raw.complete===true&&
    Number.isSafeInteger(raw.revision)&&raw.revision>0,'account-source-incomplete');
  const p=raw.profile;
  exact(p,['displayName','originalId','activeId','fixedColor']);
  requireThat(name(p.displayName)&&original(p.originalId)&&alias(p.activeId)&&
    (p.activeId===p.originalId?p.fixedColor===null:['gold','diamond','royal','pink'].includes(p.fixedColor)),
    'account-profile-invalid');
  const friends=unique(raw.friends,'pairKey',200,row=>{
    const fields=['pairKey','members','requesterUid','recipientUid','requesterPublicId','recipientPublicId','requesterName','recipientName','status'];
    if(Object.hasOwn(row,'requestRevision')){
      fields.push('requestRevision');
      requireThat(Number.isSafeInteger(row.requestRevision)&&row.requestRevision>0&&
        row.requestRevision<=raw.revision,'account-friend-request-revision');
    }
    exact(row,fields);
    const a=row.requesterUid,b=row.recipientUid;
    requireThat(member(a)&&member(b)&&a!==b&&[a,b].includes(uid)&&
      Array.isArray(row.members)&&row.members.length===2&&row.members.includes(a)&&row.members.includes(b)&&
      row.pairKey===[a,b].sort().join('__')&&alias(row.requesterPublicId)&&alias(row.recipientPublicId)&&
      (a===uid?row.requesterPublicId:row.recipientPublicId)===p.originalId&&
      name(row.requesterName)&&name(row.recipientName)&&['pending','accepted','rejected'].includes(row.status),
      'account-friend-proof');
    return {...row,members:[a,b]};
  });
  const tasks=unique(raw.tasks,'claimKey',20000,row=>{
    exact(row,['claimKey','dayId','taskId','completedMs','claimedMs']);
    requireThat(realDay(row.dayId)&&taskIds.has(row.taskId)&&row.claimKey===row.dayId+'|'+row.taskId&&
      stamp(row.completedMs)&&baghdadDay(row.completedMs)===row.dayId&&
      (row.claimedMs===null||(stamp(row.claimedMs)&&row.claimedMs>=row.completedMs&&baghdadDay(row.claimedMs)===row.dayId)),
      'account-task-proof');
    return {...row};
  });
  const taskMap=new Map(tasks.map(x=>[x.claimKey,x]));
  const league=unique(raw.league,'weekId',520,row=>{
    exact(row,['weekId','claimedKeys','completedTasks','weeklyXp']);
    const start=weekStart(row.weekId),close=start+7*86400000-6*3600000;
    requireThat(Array.isArray(row.claimedKeys)&&row.claimedKeys.length<=56&&
      new Set(row.claimedKeys).size===row.claimedKeys.length&&row.completedTasks===row.claimedKeys.length&&
      row.weeklyXp===20*row.completedTasks,'account-league-score');
    for(const k of row.claimedKeys){
      const event=taskMap.get(k);
      requireThat(event&&event.claimedMs!==null&&event.claimedMs>=start&&event.claimedMs<close,
        'account-league-claim-proof');
    }
    return {...row,claimedKeys:[...row.claimedKeys].sort()};
  });
  return {format:1,uid,revision:raw.revision,complete:true,profile:{...p},friends,tasks,league};
}
function preserveAccount(old,next){
  requireThat(old.profile.originalId===next.profile.originalId,'account-original-id-change');
  const tasks=new Map(next.tasks.map(x=>[x.claimKey,x]));
  for(const row of old.tasks){
    const n=tasks.get(row.claimKey);
    requireThat(n&&n.completedMs===row.completedMs&&(row.claimedMs===null||n.claimedMs===row.claimedMs),
      'account-task-history-regression');
  }
  const weeks=new Map(next.league.map(x=>[x.weekId,x]));
  for(const row of old.league){
    const n=weeks.get(row.weekId);
    requireThat(n&&row.claimedKeys.every(k=>n.claimedKeys.includes(k)),'account-league-history-regression');
  }
  // Friend removal/rejection may be legitimate; this view is a full snapshot
  // from the trusted source, not an append-only grant ledger.
}
async function projectAccount({store,uid}){
  return projectRevision({store,uid,sourceName:'accountSources',viewName:'account',
    historyName:'accountHistory',parseView:parseAccount,preserveView:preserveAccount,
    checkSource:async(tx,base,next)=>{
      if(next.profile.activeId===next.profile.originalId)return;
      const inventory=await tx.get(base+'/inventory/current');
      requireThat(inventory!==null,'account-active-id-unproven');
      const verified=parse(inventory,uid);
      const g=verified.idGifts.find(x=>x.identifier===next.profile.activeId);
      requireThat(g&&g.acceptance!==null&&g.grant.baseColor===next.profile.fixedColor,
        'account-active-id-unproven');
    }});
}
// 04/01: read existing wallet schema in the local demo only. No new
// document, write, role grant, phone mapping or production source import.
// The legacy-shaped records below must be synthetic and owned by the pinned
// lab UID. Both wallet balances and protected revisions are read in one tx.
function requireDemo(store,uid){
  requireThat(/^127\.0\.0\.1:[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')&&
    process.env.GCLOUD_PROJECT==='demo-deda-stage03-uid'&&
    store?.db?.projectId==='demo-deda-stage03-uid','wallet-emulator-only');
  account(uid,'lab-uid');
}
async function readWalletEvidence({store,uid}){
  requireDemo(store,uid);
  return store.runTransaction(tx=>walletEvidence(tx,uid));
}
async function walletEvidence(tx,uid,scope='lab-uid'){
  const ordinary=scope==='ordinary-google-demo';
  const base='deda_lab_uid_authority/'+uid;
  const max=9007199254740990;
  const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=max;
    const progress=parseState(await tx.get(base),uid,scope);
    const inventory=parse(await tx.get(base+'/inventory/current'),uid,scope);
    const profile=parseAccount(await tx.get(base+'/account/current'),uid,scope);
    const originalId=profile.profile.originalId;
    const user=await tx.get('users/'+uid);
    const session=await tx.get('deda_sessions/'+uid);
    const route=await tx.get('deda_share_ids/'+originalId);
    const accountKey=ordinary?'google:'+uid:uid;
    const registry=ordinary?await tx.get('deda_google_original_ids/'+uid):null;
    requireThat(user&&session&&route&&user.accountKey===accountKey&&
      (!ordinary||(registry?.publicId===originalId&&user.authMethod==='google.com'&&user.accountType==='user'))&&
      user.sharePersonalId===originalId&&session.uid===uid&&session.accountKey===accountKey&&
      route.ownerUid===uid&&route.publicId===originalId&&route.kind==='personal'&&
      route.active===true,'wallet-owner-unproven');
    const gift=await tx.get('deda_diamond_gift_balances/'+originalId);
    requireThat(gift&&gift.publicId===originalId&&
      (!ordinary&&!Object.hasOwn(gift,'ownerUid')||gift.ownerUid===uid)&&money(gift.balance),
      'wallet-gift-source-unproven');
    const admin=await tx.get('admins/'+uid);
    const phone=admin?.accountKey;
    const scoped=typeof phone==='string'&&/^9647[0-9]{9}$/.test(phone);
    const access=await tx.get('admin_entry_access/'+(scoped?phone:uid));
    const personal=await tx.get('deda_gm_personal_diamond_wallets/'+uid);
    // Only the demo's explicit active GM role AND gateway may admit a
    // personal wallet. Missing gift balance or ambiguous roles always HOLD.
    const hasManagerPersonal=!ordinary&&admin?.role==='general_manager'&&admin.active===true&&
      admin.status==='active'&&access?.accountKey===(scoped?phone:uid)&&access.active===true&&
      access.status==='active'&&access.accessType==='general_manager_gateway'&&
      access.allowedRole==='general_manager'&&
      (scoped?admin.uid===uid&&admin.email==='deda-qa-test@example.com'&&access.adminUid===uid:
        (phone==null||phone===uid));
    let managerPersonal=0;
    if(hasManagerPersonal){
      requireThat(personal&&personal.accountKey===uid&&money(personal.balance),
        'wallet-manager-source-unproven');
      managerPersonal=personal.balance;
    }else{
      // Ordinary synthetic account: all three privileged records absent.
      // A partial or conflicting record does not establish ordinary status.
      requireThat(admin===null&&access===null&&personal===null,'wallet-role-unproven');
    }
    const earned=progress.balances.earnedDiamonds;
    requireThat(money(earned)&&gift.balance<=max-earned&&
      managerPersonal<=max-earned-gift.balance,'wallet-overflow');
    return Object.freeze({format:1,uid,complete:true,sourceKind:'synthetic-lab-wallet-v1',
      progressVersion:progress.version,inventoryRevision:inventory.revision,
      accountRevision:profile.revision,originalId,
      giftResidual:gift.balance,managerPersonal,hasManagerPersonal});
}

// Existing protected projection, updated atomically from verified sources.
// Only the trusted DEMO worker may write it, never a callable/client.
async function refreshWallet({store,uid}){
  requireDemo(store,uid);
  return store.runTransaction(async tx=>{
    const next=await walletEvidence(tx,uid);
    const path='deda_lab_uid_authority/'+uid+'/wallet/current';
    const old=await tx.get(path);
    if(old!==null){
      requireThat(old.uid===uid&&old.sourceKind==='synthetic-lab-wallet-v1'&&
        old.originalId===next.originalId&&old.progressVersion<=next.progressVersion&&
        old.inventoryRevision<=next.inventoryRevision&&old.accountRevision<=next.accountRevision,
        'wallet-projection-conflict');
      if(equal(old,next))return {replayed:true,view:next};
    }
    tx.set(path,{...next});
    return {replayed:false,view:next};
  });
}

async function storeVerifiedFrames(tx,uid,original){
    const verified=[];
    for(const frameId of frames){
      const r=await tx.get('deda_lab_frame_receipts/'+original+'/frames/'+frameId);
      const o=await tx.get('deda_lab_owned_frames/'+original+'/frames/'+frameId);
      if(r===null&&o===null)continue;
      requireThat(r&&o,'store-frame-pair-incomplete');
      exact(r,['publicId','frameId','kind','cost','createdAt']);
      exact(o,['publicId','frameId','receiptId','createdAt']);
      const a=r.createdAt,b=o.createdAt;
      requireThat(r.publicId===original&&o.publicId===original&&
        r.frameId===frameId&&o.frameId===frameId&&r.kind==='lab_frame'&&
        r.cost===1000&&o.receiptId===original+'_'+frameId&&
        a&&b&&typeof a.toMillis==='function'&&typeof a.isEqual==='function'&&
        a.isEqual(b)&&stamp(Math.floor(a.toMillis())),'store-frame-proof-mismatch');
      const createdMs=Math.floor(a.toMillis());
      verified.push({frameId,receipt:{uid,frameId,kind:r.kind,cost:r.cost,createdMs},
        ownership:{uid,frameId,receiptId:uid+'_'+frameId,createdMs}});
    }
    return verified;
}

// 04/04: mirror the ORIGINAL checkout's completed receipt pair, not a
// second purchase. Trusted synthetic emulator only; no debit or new grant.
// The wallet evidence already proves the canonical original ID -> same UID.
async function syncStoreFrameReceipts({store,uid}){
  requireDemo(store,uid);
  return store.runTransaction(async tx=>{
    const evidence=await walletEvidence(tx,uid);
    const original=evidence.originalId,base='deda_lab_uid_authority/'+uid;
    const source=base+'/inventorySources/current',view=base+'/inventory/current';
    // Hadaya appends the changed gift at the end for its atomic proof.
    // Validate the full schema, but compare all three persisted copies
    // in their original order and preserve unrelated gift lists verbatim.
    const raw=await tx.get(view),old=parse(raw,uid);
    requireThat(equal(await tx.get(source),raw)&&
      equal(await tx.get(base+'/inventoryHistory/'+old.revision),raw),
      'store-inventory-history-conflict');
    const verified=await storeVerifiedFrames(tx,uid,original);
    // A projection with a prior paid item may never silently drop it.
    const checked=parse({...raw,revision:old.revision+1,frames:verified},uid);
    preserve(old,checked);
    if(equal(checked.frames,old.frames))return {replayed:true,view:raw};
    const next={...raw,revision:checked.revision,frames:checked.frames};
    const history=base+'/inventoryHistory/'+next.revision;
    requireThat(await tx.get(history)===null,'store-inventory-history-conflict');
    tx.set(source,next);tx.set(view,next);tx.set(history,next);
    return {replayed:false,view:next};
  });
}

// The fixed fixture entry and its default permissions are unchanged. Both
// ordinary candidate routes reuse the same exact debit and receipt worker.
async function purchaseStoreFrameCandidate({store,uid,frameId}){
  requireDemo(store,uid);
  const {Timestamp}=require('firebase-admin/firestore');
  return purchaseStoreFrame({store,uid,frameId,now:Timestamp.fromMillis(Date.now()),scope:'lab-uid'});
}

function verifiedOrdinaryCommandUid(store,auth){
  const {isOrdinaryCommandStore}=require('./ordinary-google-authority.cjs');
  requireThat(isOrdinaryCommandStore(store),'ordinary-google-command-store-held');
  requireThat(auth?.token?.firebase?.sign_in_provider==='google.com','ordinary-google-provider');
  return account(auth.uid,'ordinary-google-demo');
}

async function readOrdinaryGoogleWalletBalance({store,auth}){
  const uid=verifiedOrdinaryCommandUid(store,auth);
  return store.runTransaction(async tx=>{
    const current=await walletEvidence(tx,uid,'ordinary-google-demo');
    const progress=parseState(await tx.get('deda_lab_uid_authority/'+uid),uid,'ordinary-google-demo');
    return progress.balances.earnedDiamonds+current.giftResidual;
  });
}

async function purchaseOrdinaryGoogleFrame({store,auth,frameId,now}){
  const uid=verifiedOrdinaryCommandUid(store,auth);
  return purchaseStoreFrame({store,uid,frameId,now,scope:'ordinary-google-demo'});
}

// Collect only already-issued gifts. Both the original Hadaya receipt and
// the protected inventory projection must already exist and agree. This does
// not issue gifts, settle a league, create a grant, or change any client rules.
async function claimOrdinaryGoogleDiamondGift({store,auth,giftId,weekId=null,now}){
  const uid=verifiedOrdinaryCommandUid(store,auth),scope='ordinary-google-demo';
  const claimedMs=now?.toMillis?.(),weekly=weekId!==null;
  requireThat(key(giftId)&&stamp(claimedMs),'hadaya-claim-input');
  const base='deda_lab_uid_authority/'+uid;
  return store.runTransaction(async tx=>{
    const acct=parseAccount(await tx.get(base+'/account/current'),uid,scope);
    const originalId=acct.profile.originalId,ownerKey='google:'+uid;
    const [session,user,registry,route]=await Promise.all([
      'deda_sessions/'+uid,'users/'+uid,'deda_google_original_ids/'+uid,
      'deda_share_ids/'+originalId,
    ].map(p=>tx.get(p)));
    requireThat(session?.uid===uid&&session.accountKey===ownerKey&&user?.accountKey===ownerKey&&
      user.authMethod==='google.com'&&user.accountType==='user'&&user.sharePersonalId===originalId&&
      registry?.publicId===originalId&&route?.ownerUid===uid&&route.publicId===originalId&&
      route.kind==='personal'&&route.active===true,'hadaya-claim-owner');
    const end=weekly?weekStart(weekId)+WEEK_MS:0;
    requireThat(weekly?giftId==='deda-weekly-'+weekId+'-'+originalId.slice(1)
      : /^[A-Za-z0-9]{20}$/.test(giftId),'hadaya-claim-id');
    const source=base+'/inventorySources/current',view=base+'/inventory/current';
    const raw=await tx.get(view),old=parse(raw,uid,scope);
    requireThat(equal(raw,await tx.get(source))&&equal(raw,await tx.get(base+'/inventoryHistory/'+old.revision)),
      'hadaya-claim-inventory');
    const id=weekly?'deda-weekly-'+weekId+'-'+uid:giftId;
    const row=old.diamondGifts.find(g=>g.giftId===id);
    const giftPath='deda_diamond_gifts/'+giftId,gift=await tx.get(giftPath);
    const sourceType=weekly?'weekly_league':'admin';
    requireThat(row&&gift?.giftId===giftId&&gift.targetPublicId===originalId&&
      row.sourceType===sourceType&&gift.sourceType===sourceType&&row.weekId===weekId&&
      row.status===gift.status&&row.amount===gift.amount&&
      row.createdMs===gift.createdAt?.toMillis?.()&&claimedMs>=row.createdMs,
      'hadaya-claim-issued-receipt');
    if(weekly){
      requireThat(gift.adminUid==='deda-weekly-league-system'&&row.createdMs>=end,
        'hadaya-claim-weekly-proof');
    }else{
      const audit=await tx.get('admin_audit/'+giftId);
      requireThat(gift.adminUid!==uid&&audit?.action==='diamond_gift_created'&&
        audit.sourceCollection==='deda_diamond_gifts'&&audit.sourceId===giftId&&
        audit.adminUid===gift.adminUid&&audit.adminRole==='general_manager'&&
        audit.amount===row.amount&&stamp(audit.createdAt?.toMillis?.()),
        'hadaya-claim-admin-proof');
    }
    const balancePath='deda_diamond_gift_balances/'+originalId;
    const balance=await tx.get(balancePath),current=balance?.balance??0;
    requireThat(balance===null||(balance.publicId===originalId&&balance.ownerUid===uid&&
      Number.isSafeInteger(balance.balance)&&balance.balance>=0),'hadaya-claim-balance');
    if(row.status==='received'){
      requireThat(balance!==null&&row.receivedMs===gift.claimedAt?.toMillis?.()&&
        row.receivedMs<=claimedMs,'hadaya-claim-receipt-conflict');
      return {replayed:true,balance:current,amount:row.amount};
    }
    requireThat(gift.claimedAt==null&&current<=Number.MAX_SAFE_INTEGER-1-row.amount,
      'hadaya-claim-balance');
    const next={...raw,revision:old.revision+1,diamondGifts:raw.diamondGifts.map(g=>
      g.giftId===id?{...g,status:'received',receivedMs:claimedMs}:g)};
    preserve(old,parse(next,uid,scope));
    const h=base+'/inventoryHistory/'+next.revision;
    requireThat(await tx.get(h)===null,'hadaya-claim-inventory');
    const total=current+row.amount;
    tx.set(giftPath,{...gift,status:'received',claimedAt:now});
    tx.set(balancePath,{...(balance??{publicId:originalId,ownerUid:uid,createdAt:now}),
      balance:total,lastClaimGiftId:giftId,updatedAt:now});
    tx.set(view,next);tx.set(source,next);tx.set(h,next);
    return {replayed:false,balance:total,amount:row.amount};
  });
}

async function purchaseStoreFrame({store,uid,frameId,now,scope}){
  requireThat(frames.includes(frameId),'store-frame-invalid');
  const createdMs=now?.toMillis();
  requireThat(stamp(createdMs),'store-clock-invalid');
  return store.runTransaction(async tx=>{
    const evidence=await walletEvidence(tx,uid,scope),original=evidence.originalId;
    const base='deda_lab_uid_authority/'+uid, source=base+'/inventorySources/current',
      view=base+'/inventory/current',wallet=base+'/wallet/current';
    const state=parseState(await tx.get(base),uid,scope);
    // Hadaya appends the changed gift at the end for its atomic proof.
    // Validate the full schema, but compare all three persisted copies
    // in their original order and preserve unrelated gift lists verbatim.
    const raw=await tx.get(view),old=parse(raw,uid,scope);
    requireThat(equal(await tx.get(source),raw)&&
      equal(await tx.get(base+'/inventoryHistory/'+old.revision),raw),
      'store-inventory-history-conflict');
    const verified=await storeVerifiedFrames(tx,uid,original);
    // Never charge against an unsynchronized or regressed ownership source.
    requireThat(equal(verified,old.frames),'store-inventory-readback-required');
    const nativePath='deda_native_account_cosmetics/'+original;
    const native=await tx.get(nativePath);
    requireThat(native&&native.originalId===original&&Array.isArray(native.ownedFrames)&&
      Array.isArray(native.pendingFrames)&&new Set(native.ownedFrames).size===native.ownedFrames.length&&
      native.ownedFrames.every(f=>frames.includes(f))&&native.pendingFrames.length===0,
      'store-native-proof-held');
    const auditPath=base+'/framePurchases/'+frameId;
    const audit=await tx.get(auditPath);
    const owned=old.frames.find(f=>f.frameId===frameId);
    if(owned){
      if(audit!==null){
        requireThat(audit.format===1&&audit.uid===uid&&audit.originalId===original&&audit.frameId===frameId&&
          audit.cost===1000&&audit.createdMs===owned.receipt.createdMs&&
          Number.isSafeInteger(audit.progressVersion)&&audit.progressVersion<=state.version&&
          audit.payment&&['earnedDiamonds','giftedDiamonds','managerDiamonds'].every(k=>
            Number.isSafeInteger(audit.payment[k])&&audit.payment[k]>=0)&&
          Object.keys(audit.payment).length===3&&Object.values(audit.payment).reduce((a,b)=>a+b,0)===1000&&
          (audit.payment.managerDiamonds===0||audit.payment.managerDiamonds===1000)&&
          native.ownedFrames.includes(frameId),'store-purchase-audit-conflict');
        if(audit.payment.earnedDiamonds>0){
          const r=core.parseReceipt({format:1,accountKey:uid,source:'cosmetic-debit-v1',
            sourceId:'stage04-store-frame|'+original+'|'+frameId,kind:'spend',
            delta:{points:0,coins:0,xp:0,earnedDiamonds:-audit.payment.earnedDiamonds}},uid,scope);
          const k=core.eventKey(r),saved=await tx.get(base+'/receipts/'+k),event=await tx.get(base+'/events/'+k);
          requireThat(audit.eventKey===k&&saved&&event&&event.accountKey===uid&&event.eventKey===k&&
            event.receiptId===k&&event.appliedVersion===audit.progressVersion&&
            core.sameEvent(core.parseReceipt(saved,uid,scope),r)&&
            core.sameEvent(core.parseReceipt(event.receipt,uid,scope),r),'store-purchase-audit-conflict');
        }else requireThat(audit.eventKey===null,'store-purchase-audit-conflict');
      }
      return {replayed:true,view:raw,state};
    }
    requireThat(audit===null&&!native.ownedFrames.includes(frameId),'store-purchase-proof-conflict');
    const walletOld=await tx.get(wallet);
    // The demo checkout has read every authoritative source in this same
    // transaction. Refresh an older same-owner view, not its cached balance.
    const staleOwnerView=scope==='ordinary-google-demo'&&walletOld?.format===1&&
      walletOld.complete===true&&walletOld.sourceKind===evidence.sourceKind&&
      walletOld.uid===uid&&walletOld.originalId===original&&walletOld.hasManagerPersonal===false&&
      walletOld.managerPersonal===0&&['progressVersion','inventoryRevision','accountRevision'].every(k=>
        stamp(walletOld[k])&&walletOld[k]<=evidence[k]);
    requireThat(walletOld===null||equal(walletOld,evidence)||staleOwnerView,'store-wallet-refresh-required');
    const giftPath='deda_diamond_gift_balances/'+original,gmPath='deda_gm_personal_diamond_wallets/'+uid;
    const gift=await tx.get(giftPath),gm=await tx.get(gmPath);
    const payment={earnedDiamonds:0,giftedDiamonds:0,managerDiamonds:0};
    if(evidence.hasManagerPersonal){
      requireThat(evidence.managerPersonal>=1000,'store-insufficient-diamonds');
      payment.managerDiamonds=1000;
    }else{
      requireThat(state.balances.earnedDiamonds+evidence.giftResidual>=1000,'store-insufficient-diamonds');
      payment.earnedDiamonds=Math.min(1000,state.balances.earnedDiamonds);
      payment.giftedDiamonds=1000-payment.earnedDiamonds;
    }
    let nextState=state,receipt=null,eventKey=null;
    if(payment.earnedDiamonds){
      receipt=core.parseReceipt({format:1,accountKey:uid,source:'cosmetic-debit-v1',
        sourceId:'stage04-store-frame|'+original+'|'+frameId,kind:'spend',
        delta:{points:0,coins:0,xp:0,earnedDiamonds:-payment.earnedDiamonds}},uid,scope);
      eventKey=core.eventKey(receipt);
      requireThat(await tx.get(base+'/receipts/'+eventKey)===null&&
        await tx.get(base+'/events/'+eventKey)===null,'store-partial-debit');
      nextState=core.applyEvent(state,receipt,scope);
    }
    const row={frameId,receipt:{uid,frameId,kind:'lab_frame',cost:1000,createdMs},
      ownership:{uid,frameId,receiptId:uid+'_'+frameId,createdMs}};
    const checked=parse({...raw,revision:old.revision+1,frames:[...old.frames,row]},uid,scope);
    preserve(old,checked);
    const next={...raw,revision:checked.revision,frames:checked.frames};
    const history=base+'/inventoryHistory/'+next.revision;
    requireThat(await tx.get(history)===null,'store-inventory-history-conflict');
    // All checks/read operations precede the first write.
    if(receipt){
      tx.set(base+'/receipts/'+eventKey,receipt);
      tx.set(base+'/events/'+eventKey,{format:1,accountKey:uid,eventKey,receipt,receiptId:eventKey,
        appliedVersion:nextState.version,afterBalances:nextState.balances,createdAt:now});
      tx.set(base,{...nextState});
    }
    if(payment.giftedDiamonds)tx.set(giftPath,{...gift,balance:evidence.giftResidual-payment.giftedDiamonds,updatedAt:now});
    if(payment.managerDiamonds)tx.set(gmPath,{...gm,balance:evidence.managerPersonal-payment.managerDiamonds,updatedAt:now});
    tx.set('deda_lab_frame_receipts/'+original+'/frames/'+frameId,{publicId:original,frameId,kind:'lab_frame',cost:1000,createdAt:now});
    tx.set('deda_lab_owned_frames/'+original+'/frames/'+frameId,{publicId:original,frameId,receiptId:original+'_'+frameId,createdAt:now});
    tx.set(nativePath,{...native,ownedFrames:[...native.ownedFrames,frameId],updatedAt:now});
    tx.set(auditPath,{format:1,uid,originalId:original,frameId,cost:1000,payment,
      progressVersion:nextState.version,eventKey,createdMs});
    tx.set(source,next);tx.set(view,next);tx.set(history,next);
    tx.set(wallet,{...evidence,progressVersion:nextState.version,inventoryRevision:next.revision,
      giftResidual:evidence.giftResidual-payment.giftedDiamonds,managerPersonal:evidence.managerPersonal-payment.managerDiamonds});
    return {replayed:false,view:next,state:nextState,payment};
  });
}

// Capture the EXISTING trusted transaction, without committing it. The
// resulting exact approval is a synthetic emulator transport, not an issuer
// or a general client authority. Reuse the same arithmetic and receipt keys.
async function prepareStoreFrameCandidate({store,uid,frameId}){
  requireDemo(store,uid);
  let plan;
  const capture={db:store.db,serverTimestamp:()=>store.serverTimestamp(),
    runTransaction:action=>store.runTransaction(async tx=>{
      const before=new Map(),writes=new Map();
      const result=await action({
        get:async path=>{const row=await tx.get(path);before.set(path,row);return row;},
        set:(path,data)=>writes.set(path,data)});
      requireThat(!result.replayed&&writes.size>0&&writes.size<=13,
        'store-plan-not-new-purchase');
      const account=before.get('deda_lab_uid_authority/'+uid+'/account/current');
      const progress=before.get('deda_lab_uid_authority/'+uid);
      const inventory=before.get('deda_lab_uid_authority/'+uid+'/inventory/current');
      requireThat(account&&progress&&inventory,'store-plan-source-held');
      const rows=Array.from(writes,([p,after])=>{
        requireThat(before.has(p),'store-plan-missing-before');
        return {p,before:before.get(p),after};
      });
      plan={format:1,uid,originalId:account.profile.originalId,frameId,cost:1000,
        progressRevision:progress.version,inventoryRevision:inventory.revision,
        accountRevision:account.revision,rows};
      return result;
    })};
  await purchaseStoreFrameCandidate({store:capture,uid,frameId});
  return plan;
}

// Switch a previously received ID in the existing account/history and
// original public directory in ONE transaction. No grant, UID, or debit.
// Trusted emulator only; no new client permissions or production routing.
async function activateOwnedId({store,uid,identifier,expectedRevision}){
  requireDemo(store,uid);
  requireThat(alias(identifier)&&Number.isSafeInteger(expectedRevision)&&expectedRevision>0,
    'active-id-request-invalid');
  const base='deda_lab_uid_authority/'+uid;
  return store.runTransaction(async tx=>{
    const accountPath=base+'/account/current', sourcePath=base+'/accountSources/current';
    const old=parseAccount(await tx.get(accountPath),uid);
    const previous=await tx.get(sourcePath);
    const oldHistory=await tx.get(base+'/accountHistory/'+old.revision);
    requireThat(equal(old,previous)&&equal(old,oldHistory),'active-id-history-conflict');
    requireThat(old.revision===expectedRevision,'active-id-revision-conflict');
    const inv=parse(await tx.get(base+'/inventory/current'),uid);
    const invSource=await tx.get(base+'/inventorySources/current');
    const invHistory=await tx.get(base+'/inventoryHistory/'+inv.revision);
    requireThat(equal(inv,invSource)&&equal(inv,invHistory),'active-id-inventory-conflict');
    const originalId=old.profile.originalId;
    const user=await tx.get('users/'+uid),session=await tx.get('deda_sessions/'+uid);
    const route=await tx.get('deda_share_ids/'+originalId);
    requireThat(user&&session&&route&&user.accountKey===uid&&user.sharePersonalId===originalId&&
      session.uid===uid&&session.accountKey===uid&&route.ownerUid===uid&&
      route.publicId===originalId&&route.kind==='personal'&&route.active===true,
      'active-id-owner-unproven');
    const activePath='deda_stage71_active_identifier/'+originalId;
    const publicPath='deda_public_active_aliases/'+originalId;
    const active=await tx.get(activePath),pub=await tx.get(publicPath);
    requireThat(active&&pub&&active.originalId===originalId&&active.activeId===old.profile.activeId&&
      pub.originalId===originalId&&pub.activeId===old.profile.activeId&&pub.baseColor===old.profile.fixedColor,
      'active-id-directory-conflict');
    let color=null,aliasPath=null;
    if(identifier!==originalId){
      const g=inv.idGifts.find(x=>x.identifier===identifier);
      const registry=await tx.get('deda_stage71_granted_registry/'+identifier);
      const receipt=await tx.get('deda_stage74_id_gift_receipts/'+identifier);
      const competing=await tx.get('deda_share_ids/'+identifier);
      aliasPath='deda_public_alias_routes/'+identifier;
      const aliasRoute=await tx.get(aliasPath);
      requireThat(g&&g.acceptance&&registry&&receipt&&registry.identifier===identifier&&
        registry.recipientOriginalId===originalId&&registry.group===g.grant.group&&
        registry.baseColor===g.grant.baseColor&&registry.kind==='gifted'&&
        receipt.identifier===identifier&&receipt.originalId===originalId&&receipt.group===g.grant.group&&
        receipt.receivedAt&&typeof receipt.receivedAt.toMillis==='function'&&
        receipt.receivedAt.toMillis()===g.acceptance.receivedMs&&
        competing===null&&(!aliasRoute||(aliasRoute.aliasId===identifier&&aliasRoute.originalId===originalId&&
          aliasRoute.baseColor===g.grant.baseColor)), 'active-id-ownership-unproven');
      color=g.grant.baseColor;
    }
    if(identifier===old.profile.activeId)return {replayed:true,view:old};
    requireThat(old.revision<9007199254740990,'active-id-revision-overflow');
    const next=parseAccount({...old,revision:old.revision+1,
      profile:{...old.profile,activeId:identifier,fixedColor:color}},uid);
    const history=base+'/accountHistory/'+next.revision;
    requireThat(await tx.get(history)===null,'active-id-history-conflict');
    const now=store.serverTimestamp();
    tx.set(accountPath,next);tx.set(sourcePath,next);tx.set(history,next);
    tx.set(activePath,{originalId,activeId:identifier,updatedAt:now});
    tx.set(publicPath,{originalId,activeId:identifier,baseColor:color,updatedAt:now});
    if(aliasPath)tx.set(aliasPath,{aliasId:identifier,originalId,baseColor:color,updatedAt:now});
    return {replayed:false,view:next};
  });
}

// The original five-stage reserve/return operation uses the EXISTING
// receipt/event ledger and reconcile core, not a separate point balance.
// The fixed campaign exists only in the disposable demo. The user supplies
// a threshold/action, never an amount, eligibility, or a reward receipt.
const thresholds=Object.freeze([5000,10000,15000,20000,25000]);
function pointReceipt(uid,threshold,action){
  const reserve=core.parseReceipt({format:1,accountKey:uid,source:'point-reservation-v1',
    sourceId:'stage04-synthetic-tier|'+threshold,kind:'spend',
    delta:{points:-threshold,coins:0,xp:0,earnedDiamonds:0}},uid,'lab-uid');
  if(action==='reserve')return reserve;
  return core.parseReceipt({format:1,accountKey:uid,source:'point-tier-return-v1',
    sourceId:'stage04-synthetic-tier|'+threshold+'|'+core.eventKey(reserve),kind:'award',
    delta:{points:threshold+threshold/100,coins:0,xp:0,earnedDiamonds:0}},uid,'lab-uid');
}
async function pointTier({store,uid,threshold,action}){
  requireDemo(store,uid);
  const index=thresholds.indexOf(threshold);
  requireThat(index>=0&&['reserve','claim'].includes(action)&&
    !(action==='claim'&&threshold===25000),'point-tier-ineligible');
  const base='deda_lab_uid_authority/'+uid;
  return store.runTransaction(async tx=>{
    const state=parseState(await tx.get(base),uid,'lab-uid');
    // All paths are derived from the existing stable event key.
    async function evidence(receipt){
      const k=core.eventKey(receipt);
      const rp=base+'/receipts/'+k, ep=base+'/events/'+k;
      const r=await tx.get(rp),e=await tx.get(ep);
      requireThat((r===null)===(e===null),'point-tier-partial-history');
      if(r!==null)requireThat(core.sameEvent(core.parseReceipt(r,uid,'lab-uid'),receipt)&&
        e.format===1&&e.accountKey===uid&&e.eventKey===k&&e.receiptId===k&&
        core.sameEvent(core.parseReceipt(e.receipt,uid,'lab-uid'),receipt)&&
        Number.isSafeInteger(e.appliedVersion)&&e.appliedVersion>=2&&e.appliedVersion<=state.version,
        'point-tier-history-conflict');
      return {rp,ep,k,applied:e};
    }
    const reservation=await evidence(pointReceipt(uid,threshold,'reserve'));
    const target=action==='reserve'?reservation:await evidence(pointReceipt(uid,threshold,'claim'));
    if(index>0){
      const prior=await evidence(pointReceipt(uid,thresholds[index-1],'claim'));
      requireThat(prior.applied!==null,'point-tier-previous-unclaimed');
    }
    if(action==='claim')requireThat(reservation.applied!==null,'point-tier-not-reserved');
    if(target.applied!==null)return {replayed:true,state};
    const receipt=pointReceipt(uid,threshold,action);
    const next=core.applyEvent(state,receipt,'lab-uid');
    tx.set(target.rp,{...receipt});
    tx.set(target.ep,{format:1,accountKey:uid,eventKey:target.k,receipt,receiptId:target.k,
      appliedVersion:next.version,afterBalances:next.balances,createdAt:store.serverTimestamp()});
    tx.set(base,{...next});
    return {replayed:false,state:next};
  });
}

// Shared read-only wallet proof for isolated emulator candidates. No client
// balance or derived projection writes. Keep both candidate suites identical.
function generateWalletRead(originalRules){
  const anchor='      match /account/current {';
  if(originalRules.split(anchor).length!==2 || originalRules.includes('match /wallet/current {'))throw Error('wallet-rule-anchor');
  return originalRules.replace(anchor,()=>[
    '      match /wallet/current {',
    '        function sourceCurrent(w) {',
    '          let root = /databases/$(database)/documents/deda_lab_uid_authority/$(uid);',
    '          let account = get(/databases/$(database)/documents/deda_lab_uid_authority/$(uid)/account/current).data;',
    '          let gift = get(/databases/$(database)/documents/deda_diamond_gift_balances/$(w.originalId)).data;',
    '          let route = get(/databases/$(database)/documents/deda_share_ids/$(w.originalId)).data;',
    '          let user = get(/databases/$(database)/documents/users/$(uid)).data;',
    '          let session = get(/databases/$(database)/documents/deda_sessions/$(uid)).data;',
    '          return w.format == 1 && w.uid == uid && w.complete == true && w.sourceKind == "synthetic-lab-wallet-v1" &&',
    '            user.accountKey == uid && user.sharePersonalId == w.originalId && session.accountKey == uid && session.uid == uid &&',
    '            w.giftResidual is int && w.giftResidual >= 0 && w.managerPersonal is int && w.managerPersonal >= 0 &&',
    '            w.hasManagerPersonal is bool && get(root).data.balances.earnedDiamonds is int && get(root).data.balances.earnedDiamonds >= 0 &&',
    '            w.giftResidual + w.managerPersonal + get(root).data.balances.earnedDiamonds <= 9007199254740990 &&',
    '            w.originalId == account.profile.originalId && w.accountRevision == account.revision &&',
    '            w.progressVersion == get(root).data.version &&',
    '            w.inventoryRevision == get(/databases/$(database)/documents/deda_lab_uid_authority/$(uid)/inventory/current).data.revision &&',
    '            route.ownerUid == uid && route.publicId == w.originalId && route.active == true && route.kind == "personal" &&',
    '            gift.publicId == w.originalId && (!gift.keys().hasAny(["ownerUid"]) || gift.ownerUid == uid) &&',
    '            gift.balance == w.giftResidual && managerCurrent(w);',
    '        }',
    '        function managerCurrent(w) {',
    '          let ap = /databases/$(database)/documents/admins/$(uid);',
    '          let gp = /databases/$(database)/documents/admin_entry_access/$(uid);',
    '          let mp = /databases/$(database)/documents/deda_gm_personal_diamond_wallets/$(uid);',
    '          return w.hasManagerPersonal == false ?',
    '            (w.managerPersonal == 0 && !exists(ap) && !exists(gp) && !exists(mp)) :',
    '            (get(ap).data.role == "general_manager" && get(ap).data.active == true && get(ap).data.status == "active" &&',
    '            get(gp).data.accountKey == uid && get(gp).data.active == true && get(gp).data.status == "active" &&',
    '            get(gp).data.accessType == "general_manager_gateway" && get(gp).data.allowedRole == "general_manager" &&',
    '            get(mp).data.accountKey == uid && get(mp).data.balance == w.managerPersonal);',
    '        }',
    '        allow get: if owner(uid) && sourceCurrent(resource.data);',
    '        allow list, create, update, delete: if false;',
    '      }',anchor].join('\n'));
}
// Candidate rules only for the existing one-owner synthetic account.
// Base rules remain read-only, and no deployment or broad permission.
function generateFriendCandidateRules(originalRules){
  const anchor='      match /account/current {\n        allow get: if owner(uid);\n        allow list, create, update, delete: if false;\n      }';
  const tail='    match /{document=**} { allow read, write: if false; }';
  if(originalRules.split(anchor).length!==2||originalRules.split(tail).length!==2||
      originalRules.includes('function friendTransition('))throw Error('friends-rule-anchor');
  const pair=[LAB_UID,'synthetic-peer-001'].sort().join('__');
  const path='/databases/$(database)/documents/deda_lab_uid_authority/'+LAB_UID;
  const graph='/databases/$(database)/documents/deda_friendships/'+pair;
  const peer='/databases/$(database)/documents/deda_social_profiles/@DEDA-QA5678';
  const route='/databases/$(database)/documents/deda_share_ids/@DEDA-QA5678';
  const root=[
    "",
    "    function friendOwner() { return owner(\"OWNER\"); }",
    "    function friendAccount() { return get(BASE/account/current).data; }",
    "    function friendAfter() { return getAfter(BASE/account/current).data; }",
    "    function friendDirectory() {",
    "      let p=get(PEER).data;",
    "      let r=get(ROUTE).data;",
    "      return r.keys().hasOnly([\"ownerUid\",\"publicId\",\"kind\",\"active\"]) &&",
    "        r.ownerUid==\"synthetic-peer-001\" && r.publicId==\"@DEDA-QA5678\" &&",
    "        r.kind==\"personal\" && r.active==true &&",
    "        p.keys().hasOnly([\"ownerUid\",\"publicId\",\"displayName\",\"avatarStyle\",\"frameStyle\",\"backgroundStyle\",\"level\",\"badges\"]) &&",
    "        p.ownerUid==r.ownerUid && p.publicId==r.publicId && p.displayName is string &&",
    "        p.avatarStyle is int && p.frameStyle is int && p.backgroundStyle is int &&",
    "        p.level is int && p.badges is list;",
    "    }",
    "    function friendRow(a,r) {",
    "      return r.pairKey==\"PAIR\" &&",
    "        ((r.requesterUid==a.uid && r.recipientUid==\"synthetic-peer-001\" &&",
    "          r.members==[a.uid,\"synthetic-peer-001\"] && r.requesterPublicId==a.profile.originalId &&",
    "          r.recipientPublicId==\"@DEDA-QA5678\") ||",
    "         (r.recipientUid==a.uid && r.requesterUid==\"synthetic-peer-001\" &&",
    "          r.members==[\"synthetic-peer-001\",a.uid] && r.recipientPublicId==a.profile.originalId &&",
    "          r.requesterPublicId==\"@DEDA-QA5678\"));",
    "    }",
    "    function friendBefore(a) {",
    "      return a.friends.size()==0 ? !exists(GRAPH) :",
    "        a.friends.size()==1 && friendRow(a,a.friends[0]) &&",
    "          get(GRAPH).data==a.friends[0];",
    "    }",
    "    function friendAfterGraph(n) {",
    "      return n.friends.size()==0 ? !existsAfter(GRAPH) :",
    "        n.friends.size()==1 && getAfter(GRAPH).data==n.friends[0];",
    "    }",
    "    function friendSend(a,n) {",
    "      let p=get(PEER).data;",
    "      return n.friends==[{",
    "        \"pairKey\":\"PAIR\",\"members\":[a.uid,\"synthetic-peer-001\"],",
    "        \"requesterUid\":a.uid,\"recipientUid\":\"synthetic-peer-001\",",
    "        \"requesterPublicId\":a.profile.originalId,\"recipientPublicId\":\"@DEDA-QA5678\",",
    "        \"requesterName\":a.profile.displayName,\"recipientName\":p.displayName,",
    "        \"status\":\"pending\",\"requestRevision\":n.revision",
    "      }] && (a.friends.size()==0 || a.friends[0].status==\"rejected\");",
    "    }",
    "    function friendRespond(a,n) {",
    "      return a.friends.size()==1 && n.friends.size()==1 &&",
    "        a.friends[0].status==\"pending\" && a.friends[0].recipientUid==a.uid &&",
    "        n.friends[0].diff(a.friends[0]).affectedKeys().hasOnly([\"status\"]) &&",
    "        n.friends[0].status in [\"accepted\",\"rejected\"];",
    "    }",
    "    function friendTransition(a,n) {",
    "      return a.uid==\"OWNER\" && a.profile.originalId==\"@DEDA-QA1234\" &&",
    "        a.complete==true && a.format==1 &&",
    "        n.diff(a).affectedKeys().hasOnly([\"revision\",\"friends\"]) &&",
    "        n.revision==a.revision+1 && n.revision<=9007199254740990 &&",
    "        friendDirectory() && friendBefore(a) && friendAfterGraph(n) &&",
    "        (friendSend(a,n) || friendRespond(a,n) ||",
    "          (a.friends.size()==1 && a.friends[0].status==\"accepted\" && n.friends.size()==0));",
    "    }",
    "    function friendLinked(a,n) {",
    "      return n.revision==a.revision+1 &&",
    "        get(BASE/accountSources/current).data==a &&",
    "        get(BASE/accountHistory/$(string(a.revision))).data==a &&",
    "        !exists(BASE/accountHistory/$(string(n.revision))) &&",
    "        getAfter(BASE/accountSources/current).data==n &&",
    "        getAfter(BASE/accountHistory/$(string(n.revision))).data==n;",
    "    }",
    "    match /deda_share_ids/{id} {",
    "      allow get: if friendOwner() && id==\"@DEDA-QA5678\" && friendDirectory();",
    "      allow list, write: if false;",
    "    }",
    "    match /deda_social_profiles/{id} {",
    "      allow get: if friendOwner() && id==\"@DEDA-QA5678\" && friendDirectory();",
    "      allow list, write: if false;",
    "    }",
    "    match /deda_friendships/{id} {",
    "      allow get: if friendOwner() && id==\"PAIR\";",
    "      allow create, update: if friendOwner() && id==\"PAIR\" &&",
    "        friendAfter().revision==friendAccount().revision+1 &&",
    "        friendAfter().friends==[request.resource.data];",
    "      allow delete: if friendOwner() && id==\"PAIR\" &&",
    "        friendAfter().revision==friendAccount().revision+1 &&",
    "        friendAfter().friends==[];",
    "      allow list: if false;",
    "    }"
  ].join('\n')
    .replaceAll('OWNER',()=>LAB_UID).replaceAll('PAIR',()=>pair)
    .replaceAll('BASE',()=>path).replaceAll('GRAPH',()=>graph)
    .replaceAll('PEER',()=>peer).replaceAll('ROUTE',()=>route);
  const block=anchor.replace('allow list, create, update, delete: if false;',
    'allow update: if owner(uid) && friendTransition(resource.data,request.resource.data) && friendLinked(resource.data,request.resource.data);\n        allow list, create, delete: if false;')+
    '\n      match /accountSources/current {\n        allow update: if owner(uid) && resource.data==friendAccount() && request.resource.data==friendAfter() && friendAfter().revision==friendAccount().revision+1;\n        allow read, create, delete: if false;\n      }\n      match /accountHistory/{revision} {\n        allow create: if owner(uid) && revision==string(friendAfter().revision) && request.resource.data==friendAfter() && friendAfter().revision==friendAccount().revision+1;\n        allow read, update, delete: if false;\n      }';
  return originalRules.replace(anchor,()=>block).replace(tail,()=>root+tail);
}

// 04/03: read-only fixture for the existing weekly paths. No client writes,
// no second Auth user and no settlement. The emulator caller seeds these
// documents explicitly; this helper does not write to any database.
async function buildLeagueCandidate({store,uid,weekId,peerTasks=[]}){
  requireDemo(store,uid);
  const start=weekStart(weekId),close=start+7*86400000-6*3600000;
  const {Timestamp}=require('firebase-admin/firestore');
  const base='deda_lab_uid_authority/'+uid;
  return store.runTransaction(async tx=>{
    const raw=await tx.get(base+'/account/current');
    const a=parseAccount(raw,uid);
    requireThat(equal(raw,await tx.get(base+'/accountSources/current'))&&
      equal(raw,await tx.get(base+'/accountHistory/'+a.revision))&&
      a.profile.originalId==='@DEDA-QA1234','league-fixture-owner-proof');
    const peer='@DEDA-QA5678',other='synthetic-peer-001';
    const route=await tx.get('deda_share_ids/'+peer),p=await tx.get('deda_social_profiles/'+peer);
    requireThat(route?.ownerUid===other&&route.publicId===peer&&route.kind==='personal'&&
      route.active===true&&p?.ownerUid===other&&p.publicId===peer&&name(p.displayName),
      'league-fixture-peer-proof');
    const valid=rows=>unique(rows,'claimKey',20000,t=>{
      exact(t,['claimKey','dayId','taskId','completedMs','claimedMs']);
      requireThat(realDay(t.dayId)&&taskIds.has(t.taskId)&&t.claimKey===t.dayId+'|'+t.taskId&&
        stamp(t.completedMs)&&baghdadDay(t.completedMs)===t.dayId&&
        (t.claimedMs===null||(stamp(t.claimedMs)&&t.claimedMs>=t.completedMs&&
          baghdadDay(t.claimedMs)===t.dayId)),'league-fixture-task-proof');
      return t;
    }).filter(t=>t.claimedMs!==null&&t.claimedMs>=start&&t.claimedMs<close);
    const own=valid(a.tasks),otherRows=valid(peerTasks);
    const claimed=own.map(x=>x.claimKey).sort();
    requireThat(equal(claimed,a.league.find(x=>x.weekId===weekId)?.claimedKeys??[]),
      'league-fixture-owner-claims');
    const path='deda_weekly_direct_weeks/'+weekId,docs={},rows=[];
    function add(id,ownerUid,activeId,displayName,tasks){
      requireThat(tasks.length<=56,'league-fixture-claim-limit');
      if(!tasks.length)return;
      const sorted=[...tasks].sort((x,y)=>x.claimedMs-y.claimedMs||x.claimKey.localeCompare(y.claimKey));
      const last=sorted.at(-1),keys=tasks.map(x=>x.claimKey).sort();
      rows.push({publicId:id,ownerUid,activeId,displayName,claimedKeys:keys,reachedMs:last.claimedMs});
      docs[path+'/scores/'+id]={weekId,weekStart:Timestamp.fromMillis(start),publicId:id,
        displayName,claimedKeys:keys,lastClaimKey:last.claimKey,completedTasks:keys.length,
        weeklyXp:keys.length*20,updatedAt:Timestamp.fromMillis(last.claimedMs)};
    }
    add(a.profile.originalId,uid,a.profile.activeId,a.profile.displayName,own);
    add(peer,other,peer,p.displayName,otherRows);
    docs[path]={format:1,synthetic:true,complete:true,ownerUid:uid,weekId,
      accountRevision:a.revision,rows};
    return docs;
  });
}

// 04/03 bridge: the existing worker creates exactly one legacy Hadaya gift.
// Import that *existing* receipt into the protected UID inventory, using the
// existing prize planner. No gift issuance, claim, balance or admin mutation.
// This candidate is restricted to the same synthetic owner and peer in demo.
async function syncLeagueGiftCandidate({store,uid,weekId,atMs}){
  return leagueGiftEvidence({store,uid,weekId,atMs});
}
async function leagueGiftEvidence({store,uid,weekId,atMs,inspectOnly=false,transaction=null}){
  requireDemo(store,uid);
  const start=weekStart(weekId),end=start+WEEK_MS,cutoff=end-6*3600000;
  requireThat(Number.isSafeInteger(atMs)&&atMs>=end,'league-gift-before-close');
  const db=store.db,base='deda_lab_uid_authority/'+uid;
  const ownerId='@DEDA-QA1234',peerId='@DEDA-QA5678',peerUid='synthetic-peer-001';
  const weekPath='deda_weekly_direct_weeks/'+weekId;
  const floor=[250,200,150,100,100,100,100,100,100,100];
  const work=async tx=>{
    const get=async path=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
    const acct=parseAccount(await get(base+'/account/current'),uid);
    requireThat(acct.profile.originalId===ownerId&&
      equal(acct,await get(base+'/accountSources/current'))&&
      equal(acct,await get(base+'/accountHistory/'+acct.revision)),
      'league-gift-account-conflict');
    const user=await get('users/'+uid),session=await get('deda_sessions/'+uid);
    requireThat(user?.accountKey===uid&&user.sharePersonalId===ownerId&&
      session?.uid===uid&&session.accountKey===uid,'league-gift-owner-conflict');
    for(const [id,who] of [[ownerId,uid],[peerId,peerUid]]){
      const route=await get('deda_share_ids/'+id);
      requireThat(route?.ownerUid===who&&route.publicId===id&&
        route.kind==='personal'&&route.active===true,'league-gift-directory-conflict');
    }
    const proof=await get(weekPath);
    exact(proof,['format','synthetic','complete','ownerUid','weekId','accountRevision','rows']);
    requireThat(proof.format===1&&proof.synthetic===true&&proof.complete===true&&
      proof.ownerUid===uid&&proof.weekId===weekId&&Number.isSafeInteger(proof.accountRevision)&&
      proof.accountRevision>=1&&proof.accountRevision<=acct.revision&&
      Array.isArray(proof.rows)&&proof.rows.length<=2,'league-gift-ranking-conflict');
    const scores=await tx.get(db.collection(weekPath+'/scores').limit(3));
    requireThat(scores.size===proof.rows.length,'league-gift-ranking-conflict');
    const records=scores.docs.map(d=>({id:d.id,data:d.data()})),seen=new Set();
    const ownClaims=acct.league.find(x=>x.weekId===weekId)?.claimedKeys??[];
    const ownTimes=acct.tasks.filter(t=>ownClaims.includes(t.claimKey)).map(t=>t.claimedMs);
    if(proof.accountRevision!==acct.revision){
      const prior=parseAccount(await get(base+'/accountHistory/'+proof.accountRevision),uid);
      requireThat(prior.revision===proof.accountRevision&&equal(prior.profile,acct.profile)&&
        equal(prior.league.find(x=>x.weekId===weekId)??null,acct.league.find(x=>x.weekId===weekId)??null)&&
        equal(prior.tasks.filter(t=>ownClaims.includes(t.claimKey)),
          acct.tasks.filter(t=>ownClaims.includes(t.claimKey))),'league-gift-ranking-conflict');
    }
    for(const p of proof.rows){
      exact(p,['publicId','ownerUid','activeId','displayName','claimedKeys','reachedMs']);
      const isOwner=p.publicId===ownerId;
      requireThat(!seen.has(p.publicId)&&
        (isOwner?p.ownerUid===uid&&p.activeId===acct.profile.activeId&&
          p.displayName===acct.profile.displayName:p.publicId===peerId&&
          p.ownerUid===peerUid&&p.activeId===peerId)&&
        Array.isArray(p.claimedKeys)&&p.claimedKeys.length>=1&&p.claimedKeys.length<=56&&
        new Set(p.claimedKeys).size===p.claimedKeys.length&&
        p.claimedKeys.every(k=>{
          if(typeof k!=='string')return false;
          const [day,task,...rest]=k.split('|');
          return !rest.length&&realDay(day)&&taskIds.has(task)&&
            Date.parse(day+'T09:00:00Z')>=start&&Date.parse(day+'T09:00:00Z')<cutoff;
        })&&Number.isSafeInteger(p.reachedMs)&&p.reachedMs>=start&&p.reachedMs<cutoff,
        'league-gift-ranking-conflict');
      seen.add(p.publicId);
      const s=records.find(r=>r.id===p.publicId)?.data;
      requireThat(s&&s.publicId===p.publicId&&s.weekId===weekId&&
        s.displayName===p.displayName&&s.updatedAt?.toMillis?.()===p.reachedMs&&
        s.weeklyXp===20*p.claimedKeys.length&&s.completedTasks===p.claimedKeys.length&&
        equal(s.claimedKeys,p.claimedKeys)&&(!isOwner||(equal(p.claimedKeys,ownClaims)&&
          ownTimes.length===ownClaims.length&&p.reachedMs===Math.max(...ownTimes))),
        'league-gift-score-conflict');
    }
    requireThat(seen.has(ownerId)===(ownClaims.length>0),'league-gift-owner-score-missing');
    const amounts=await get('deda_weekly_direct_prize_plans/'+weekId);
    const control=await get('deda_weekly_direct_control/active');
    requireThat(amounts?.weekId===weekId&&Array.isArray(amounts.amounts)&&
      amounts.amounts.length===10&&amounts.amounts.every((n,i)=>
        Number.isSafeInteger(n)&&n>=floor[i]&&n<=1000000),'league-gift-plan-conflict');
    requireThat(control?.weekId===weekId&&control.paused===false,'league-gift-control-held');
    const reviews=await tx.get(db.collection('deda_weekly_direct_reviews/'+weekId+'/users').limit(3));
    requireThat(reviews.size<=2,'league-gift-review-conflict');
    const freezes=new Map();
    for(const d of reviews.docs){
      const v=d.data();
      requireThat(seen.has(d.id)&&typeof v.frozen==='boolean','league-gift-review-conflict');
      freezes.set(d.id,v.frozen);
    }
    const result=plan({weekId,atMs,records,freezes,approvedAmounts:amounts.amounts});
    const winner=result.winners.find(w=>w.publicId===ownerId);
    const old=parse(await get(base+'/inventory/current'),uid);
    requireThat(equal(old,await get(base+'/inventorySources/current'))&&
      equal(old,await get(base+'/inventoryHistory/'+old.revision)),'league-gift-inventory-conflict');
    const canonicalId='deda-weekly-'+weekId+'-'+uid;
    const prior=old.diamondGifts.find(g=>g.giftId===canonicalId);
    const legacyId='deda-weekly-'+weekId+'-'+ownerId.slice(1);
    const gift=await get('deda_diamond_gifts/'+legacyId);
    if(!winner||!gift){
      requireThat(!prior&&!gift,'league-gift-existing-conflict');
      return {state:winner?'awaiting-issuance':'not-eligible',view:old,winner,winnerCount:result.winners.length};
    }
    const created=gift.createdAt?.toMillis?.(),received=gift.claimedAt?.toMillis?.();
    requireThat(winner.giftId===legacyId&&gift.giftId===legacyId&&
      gift.sourceType==='weekly_league'&&gift.adminUid==='deda-weekly-league-system'&&
      gift.targetPublicId===ownerId&&gift.targetName===winner.name&&gift.amount===winner.amount&&
      Number.isSafeInteger(created)&&created>=end&&created<=atMs&&
      (gift.status==='pending'?gift.claimedAt==null:
        gift.status==='received'&&Number.isSafeInteger(received)&&received>=created&&received<=atMs),
      'league-gift-receipt-conflict');
    const nextGift={giftId:canonicalId,uid,sourceType:'weekly_league',weekId,
      amount:winner.amount,status:gift.status,createdMs:created,
      receivedMs:gift.status==='received'?received:null};
    if(inspectOnly)return {state:'verified-issued',view:old,winner,winnerCount:result.winners.length};
    if(prior&&equal(prior,nextGift))return {state:'replayed',view:old};
    const next=parse({...old,revision:old.revision+1,
      diamondGifts:[...old.diamondGifts.filter(g=>g.giftId!==canonicalId),nextGift]},uid);
    preserve(old,next);
    const history=base+'/inventoryHistory/'+next.revision;
    requireThat(await get(history)===null,'league-gift-inventory-conflict');
    tx.set(db.doc(base+'/inventory/current'),next);
    tx.set(db.doc(base+'/inventorySources/current'),next);
    tx.set(db.doc(history),next);
    return {state:'projected',view:next};
  };
  return transaction?work(transaction):db.runTransaction(work);
}


// Use the ORIGINAL payout worker and its original deterministic gift path.
// One authenticated synthetic account only. All proof is rechecked inside
// the actual gift transaction; no alternate issuer or new authority.
async function settleLeagueCandidate({store,uid,weekId,atMs}){
  requireDemo(store,uid);
  const end=weekStart(weekId)+WEEK_MS;
  requireThat(Number.isSafeInteger(atMs)&&atMs>=end&&atMs<end+36*3600000,
    'league-settlement-window');
  const inspect=transaction=>leagueGiftEvidence({store,uid,weekId,atMs,
    inspectOnly:true,transaction});
  const opening=await inspect(null);
  // The peer is not a real account and must never receive a gift.
  requireThat(opening.winnerCount===1&&opening.winner?.publicId==='@DEDA-QA1234',
    'league-settlement-single-proven-owner');
  const {settleWeek}=require('./deda_weekly_direct_prize_worker.cjs');
  const {Timestamp}=require('firebase-admin/firestore');
  const dry=await settleWeek(store.db,weekId,atMs,{dryRun:true});
  requireThat(dry.eligible===1&&dry.diamonds===opening.winner.amount&&
    equal(dry.receipts,[opening.winner.giftId]),'league-settlement-plan-changed');
  const report=await settleWeek(store.db,weekId,atMs,{
    dryRun:false,clockTimestamp:()=>Timestamp.fromMillis(atMs),
    verifyDemoCandidate:async ({tx,winner})=>{
      const fresh=await inspect(tx);
      requireThat(fresh.winnerCount===1&&equal(fresh.winner,opening.winner)&&
        equal(winner,fresh.winner),'league-settlement-proof-changed');
    },
  });
  requireThat(report.created+report.existing===1&&report.invalid===0&&report.held===0,
    'league-settlement-held');
  // The original pending receipt is the source of truth; re-run safely
  // after interruption. Projection never credits the balance.
  const projected=await syncLeagueGiftCandidate({store,uid,weekId,atMs});
  return {report,projection:projected.state,view:projected.view};
}

function generateLeagueCandidateRules(originalRules){
  const tail='    match /{document=**} { allow read, write: if false; }';
  if(originalRules.split(tail).length!==2||originalRules.includes('function leagueFixtureOwner('))
    throw Error('league-rule-anchor');
  const root=[
    '    function leagueFixtureOwner() { return owner("'+LAB_UID+'"); }',
    '    function fixtureWeek(w) { return w.matches("^20[0-9]{2}-[0-9]{2}-[0-9]{2}$"); }',
    '    function fixtureComplete(w) {',
    '      let p=get(/databases/$(database)/documents/deda_weekly_direct_weeks/$(w)).data;',
    '      return p.synthetic==true && p.complete==true && p.ownerUid=="'+LAB_UID+'" && p.weekId==w;',
    '    }',
    '    match /deda_weekly_direct_weeks/{w} {',
    '      allow get: if leagueFixtureOwner() && fixtureWeek(w);',
    '      allow list, write: if false;',
    '      match /scores/{id} {',
    '        allow get: if leagueFixtureOwner() && fixtureWeek(w) && fixtureComplete(w);',
    '        allow list: if leagueFixtureOwner() && fixtureWeek(w) && fixtureComplete(w) && request.query.limit<=5001;',
    '        allow write: if false;',
    '      }',
    '    }',
    '    match /deda_weekly_direct_prize_plans/{w} {',
    '      allow get: if leagueFixtureOwner() && fixtureWeek(w) && fixtureComplete(w);',
    '      allow list, write: if false;',
    '    }',
    '    match /deda_weekly_direct_control/active {',
    '      allow get: if leagueFixtureOwner();',
    '      allow list, write: if false;',
    '    }',
    '    match /deda_share_ids/{id} {',
    '      allow get: if leagueFixtureOwner() && id in ["@DEDA-QA1234","@DEDA-QA5678"];',
    '      allow list, write: if false;',
    '    }',
    '    match /deda_social_profiles/{id} {',
    '      allow get: if leagueFixtureOwner() && id in ["@DEDA-QA1234","@DEDA-QA5678"];',
    '      allow list, write: if false;',
    '    }',
  ].join('\n')+'\n';
  return originalRules.replace(tail,()=>root+tail);
}

// Reuse the existing Stage71 grant and Stage74 receipt in the protected
// inventory transaction. Optional issue/receive operations are trusted
// emulator-only, never a public callable, client authority or catalog seed.
async function syncHadayaReceiptCandidate({store,uid,kind,id,operation='sync',
    color=null,recipientOriginalId=null,nowMs=null}){
  requireDemo(store,uid);
  requireThat(kind==='identifier'?alias(id):kind==='admin'&&key(id),'hadaya-receipt-key');
  requireThat(operation==='sync'||(kind==='identifier'&&['grant','receive'].includes(operation)&&
    stamp(nowMs)),'hadaya-identifier-operation');
  const base='deda_lab_uid_authority/'+uid;
  const source=base+'/inventorySources/current',view=base+'/inventory/current';
  return store.runTransaction(async tx=>{
    const account=parseAccount(await tx.get(base+'/account/current'),uid);
    const originalId=account.profile.originalId;
    const user=await tx.get('users/'+uid),session=await tx.get('deda_sessions/'+uid);
    const route=await tx.get('deda_share_ids/'+originalId);
    requireThat(originalId==='@DEDA-QA1234'&&user?.accountKey===uid&&
      user.sharePersonalId===originalId&&session?.uid===uid&&session.accountKey===uid&&
      route?.ownerUid===uid&&route.publicId===originalId&&route.kind==='personal'&&route.active===true&&
      equal(account,await tx.get(base+'/accountSources/current'))&&
      equal(account,await tx.get(base+'/accountHistory/'+account.revision)),
      'hadaya-receipt-owner');
    const old=parse(await tx.get(view),uid);
    requireThat(equal(old,await tx.get(source))&&
      equal(old,await tx.get(base+'/inventoryHistory/'+old.revision)),
      'hadaya-receipt-inventory');
    const field=kind==='identifier'?'idGifts':'diamondGifts';
    const identifier=kind==='identifier'?'identifier':'giftId';
    const previous=old[field].find(row=>row[identifier]===id);
    let projected;
    const writes=[];
    if(kind==='identifier'){
      const gp='deda_stage71_granted_registry/'+id,rp='deda_stage74_id_gift_receipts/'+id;
      const cp='deda_stage71_admin_catalog/'+id;
      let grant=await tx.get(gp),receipt=await tx.get(rp),catalog=null;
      if(operation!=='sync'){
        catalog=await tx.get(cp);
        requireThat(id!==originalId&&catalog?.identifier===id&&catalog.group==='001'&&
          Number.isInteger(catalog.sequence)&&catalog.sequence>=1&&catalog.sequence<=100&&
          ['gold','diamond','royal','pink'].includes(catalog.baseColor),'hadaya-identifier-catalog');
        const {Timestamp}=require('firebase-admin/firestore');
        if(operation==='grant'){
          requireThat(recipientOriginalId===originalId&&['gold','diamond','royal','pink'].includes(color),
            'hadaya-identifier-recipient-color');
          const admin=await tx.get('admins/'+uid),phone=admin?.accountKey;
          requireThat(admin?.uid===uid&&admin.email==='deda-qa-test@example.com'&&
            admin.active===true&&admin.status==='active'&&admin.role==='general_manager'&&
            typeof phone==='string'&&/^9647[0-9]{9}$/.test(phone),'hadaya-identifier-manager');
          const gateway=await tx.get('admin_entry_access/'+phone);
          requireThat(gateway?.accountKey===phone&&gateway.adminUid===uid&&gateway.active===true&&
            gateway.status==='active'&&gateway.allowedRole==='general_manager'&&
            gateway.accessType==='general_manager_gateway','hadaya-identifier-manager');
          if(grant===null){
            requireThat(!previous&&receipt===null&&catalog.status==='available'&&
              catalog.recipientOriginalId==null&&catalog.grantedAt==null,'hadaya-identifier-unavailable');
            for(const p of ['deda_share_ids/','deda_public_alias_routes/',
              'deda_owned_identifier_registry/','deda_owned_identifier_aliases/']){
              requireThat(await tx.get(p+id)===null,'hadaya-identifier-collision');
            }
            const time=Timestamp.fromMillis(nowMs);
            grant={identifier:id,recipientOriginalId:originalId,group:catalog.group,
              baseColor:color,kind:'gifted',grantedByUid:uid,grantedAt:time};
            catalog={...catalog,status:'gifted',recipientOriginalId:originalId,baseColor:color,grantedAt:time};
            writes.push([gp,grant],[cp,catalog]);
          }else{
            requireThat(grant.baseColor===color&&grant.recipientOriginalId===originalId,
              'hadaya-identifier-locked');
          }
        }else{
          requireThat(previous&&grant?.recipientOriginalId===originalId&&grant.kind==='gifted'&&
            grant.grantedAt?.toMillis?.()===previous.grant.grantedMs&&nowMs>=previous.grant.grantedMs,
            'hadaya-identifier-not-granted');
          if(receipt===null){
            requireThat(previous.acceptance===null,'hadaya-identifier-receipt-missing');
            receipt={identifier:id,originalId,group:grant.group,receivedAt:Timestamp.fromMillis(nowMs)};
            writes.push([rp,receipt]);
          }
        }
      }
      requireThat(grant?.identifier===id&&grant.recipientOriginalId===originalId&&
        grant.kind==='gifted'&&(!previous||
          grant.group===previous.grant.group&&grant.baseColor===previous.grant.baseColor),
        'hadaya-identifier-original-receipt');
      const grantedMs=grant.grantedAt?.toMillis?.();
      if(operation!=='sync'||!previous || receipt===null){
        catalog??=await tx.get(cp);
        requireThat(grant.grantedByUid===uid&&stamp(grantedMs)&&
          (!previous||previous.grant.grantedMs===grantedMs)&&
          catalog?.identifier===id&&catalog.recipientOriginalId===originalId&&
          catalog.status==='gifted'&&catalog.group===grant.group&&
          catalog.baseColor===grant.baseColor&&catalog.grantedAt?.toMillis?.()===grantedMs,
          'hadaya-identifier-original-grant');
      }
      if(receipt!==null)requireThat(receipt.identifier===id&&
        receipt.originalId===originalId&&receipt.group===grant.group&&
        (operation==='sync'||stamp(receipt.receivedAt?.toMillis?.())&&
          receipt.receivedAt.toMillis()>=grantedMs&&receipt.receivedAt.toMillis()<=nowMs),
        'hadaya-identifier-original-receipt');
      projected={identifier:id,grant:previous?.grant??{
        uid,identifier:id,group:grant.group,baseColor:grant.baseColor,kind:'gifted',grantedMs,
      },acceptance:receipt===null?null:{uid,identifier:id,group:grant.group,
        receivedMs:receipt.receivedAt?.toMillis?.()}};
    }else{
      const receipt=await tx.get('deda_diamond_gifts/'+id);
      const createdMs=receipt?.createdAt?.toMillis?.();
      requireThat(receipt?.giftId===id&&receipt.sourceType==='admin'&&
        receipt.targetPublicId===originalId&&stamp(createdMs)&&
        ['pending','received'].includes(receipt.status),'hadaya-admin-original-receipt');
      if(previous){
        requireThat(previous.sourceType==='admin'&&receipt.amount===previous.amount&&
          createdMs===previous.createdMs,'hadaya-admin-original-receipt');
      }else{
        const admin=await tx.get('admins/'+uid);
        const phone=admin?.accountKey;
        requireThat(typeof phone==='string'&&/^9647[0-9]{9}$/.test(phone)&&
          admin.uid===uid&&admin.status==='active'&&admin.active===true&&
          admin.role==='general_manager'&&receipt.adminUid===uid&&
          receipt.status==='pending','hadaya-admin-issue-authority');
        const gateway=await tx.get('admin_entry_access/'+phone);
        const wallet=await tx.get('deda_admin_diamond_wallets/'+uid);
        requireThat(gateway?.adminUid===uid&&gateway.accountKey===phone&&
          gateway.active===true&&gateway.status==='active'&&
          gateway.accessType==='general_manager_gateway'&&gateway.allowedRole==='general_manager'&&
          wallet?.adminUid===uid&&wallet.lastGiftId===id&&
          [1000000,100000000].includes(wallet.initialBalance)&&
          Number.isSafeInteger(wallet.balance)&&wallet.balance>=0&&
          Number.isSafeInteger(receipt.amount)&&receipt.amount>0&&receipt.amount<=1000000&&
          wallet.balance<=wallet.initialBalance-receipt.amount&&
          wallet.updatedAt?.isEqual?.(receipt.createdAt)===true,
          'hadaya-admin-issue-debit');
      }
      requireThat(receipt.status==='received'||receipt.claimedAt==null,
        'hadaya-admin-original-receipt');
      projected={giftId:id,uid,sourceType:'admin',weekId:null,amount:receipt.amount,
        status:receipt.status,createdMs,
        receivedMs:receipt.status==='received'?receipt.claimedAt?.toMillis?.():null};
    }
    if(equal(previous,projected)){
      requireThat(writes.length===0,'hadaya-identifier-partial-write');
      return {replayed:true,view:old};
    }
    const next=parse({...old,revision:old.revision+1,
      [field]:previous ? old[field].map(row=>row[identifier]===id?projected:row)
        : [...old[field],projected]},uid);
    preserve(old,next);
    const history=base+'/inventoryHistory/'+next.revision;
    requireThat(await tx.get(history)===null,'hadaya-receipt-inventory');
    for(const [path,row] of writes)tx.set(path,row);
    tx.set(source,next);tx.set(view,next);tx.set(history,next);
    return {replayed:false,view:next};
  });
}

// Read the original gift cards for the already approved fixture account only.
function generateGiftsReadCandidateRules(originalRules){
  const tail='    match /{document=**} { allow read, write: if false; }';
  if(originalRules.split(tail).length!==2||originalRules.includes('function hadayaFixtureOwner('))
    throw Error('gifts-rule-anchor');
  const root=[
    '    function hadayaFixtureOwner() {',
    '      let principal = "'+LAB_UID+'";',
    '      let account = get(/databases/$(database)/documents/deda_lab_uid_authority/$(principal)/account/current).data;',
    '      return owner(principal) && account.uid == principal && account.complete == true &&',
    '        account.profile.originalId == "@DEDA-QA1234";',
    '    }',
    '    match /deda_diamond_gifts/{id} {',
    '      allow get, list: if hadayaFixtureOwner() && resource.data.targetPublicId == "@DEDA-QA1234";',
    '      allow write: if false;',
    '    }',
  ].join('\n')+'\n';
  return originalRules.replace(tail,()=>root+tail);
}

// 04/02: exercise the original relationship operations in a trusted DEMO
// transaction. The peer is a synthetic fixture, never a new Auth user.
// No callable/client writer or production permission; a second real owner's
// projection and public directory authorization require later integration.
async function executeFriendCandidateCommand({store,uid,command}){
  requireDemo(store,uid);
  exact(command,['format','action','peerUid','peerPublicId','pairKey','expectedRevision','requestRevision']);
  requireThat(command.format===1&&command.peerUid==='synthetic-peer-001'&&
    command.peerPublicId==='@DEDA-QA5678'&&
    command.pairKey===[uid,command.peerUid].sort().join('__')&&
    (command.requestRevision===null||stamp(command.requestRevision)),'friends-command-invalid');
  // Internal emulator worker, NOT a client endpoint.
  return mutateFriendCandidate({store,uid,peerUid:command.peerUid,
    expectedRevision:command.expectedRevision,action:command.action,
    expectedRequestRevision:command.requestRevision});
}
async function mutateFriendCandidate({store,uid,peerUid,expectedRevision,action,simulatePeer=false,expectedRequestRevision=undefined}){
  requireDemo(store,uid);
  requireThat(peerUid==='synthetic-peer-001'&&peerUid!==uid&&
    Number.isSafeInteger(expectedRevision)&&expectedRevision>=1&&
    typeof simulatePeer==='boolean'&&
    ['send','accept','reject','remove'].includes(action),'friends-candidate-input');
  // Only the trusted demo worker may simulate the already-existing peer.
  // The authenticated owner remains pinned by requireDemo; this flag is
  // never an Auth principal, callable parameter, or client permission.
  const actor=simulatePeer?peerUid:uid;
  const recipient=simulatePeer?uid:peerUid;
  const base='deda_lab_uid_authority/'+uid;
  const pair=[uid,peerUid].sort().join('__');
  // Use the same SDK transaction as the trusted store; removal requires a
  // real document delete, not a fabricated rejection or tombstone.
  return store.db.runTransaction(async tx=>{
    const ref=path=>store.db.doc(path);
    const get=async path=>{const row=await tx.get(ref(path));return row.exists?row.data():null;};
    const old=parseAccount(await get(base+'/account/current'),uid);
    const source=await get(base+'/accountSources/current');
    const history=await get(base+'/accountHistory/'+old.revision);
    requireThat(old.revision===expectedRevision&&old.revision<9007199254740990&&
      equal(old,source)&&equal(old,history),'friends-revision-conflict');
    const user=await get('users/'+uid),session=await get('deda_sessions/'+uid);
    const original=old.profile.originalId,peerId='@DEDA-QA5678';
    const own=await get('deda_share_ids/'+original),route=await get('deda_share_ids/'+peerId);
    const profile=await get('deda_social_profiles/'+peerId);
    function verifiedRoute(row,owner,id){
      return row&&row.ownerUid===owner&&row.publicId===id&&row.kind==='personal'&&row.active===true;
    }
    requireThat(user?.accountKey===uid&&user.sharePersonalId===original&&
      session?.uid===uid&&session.accountKey===uid&&verifiedRoute(own,uid,original)&&
      peerId!==original&&peerId!==old.profile.activeId&&verifiedRoute(route,peerUid,peerId)&&
      profile?.ownerUid===peerUid&&profile.publicId===peerId&&name(profile.displayName),
      'friends-directory-owner-unproven');
    const graphPath='deda_friendships/'+pair;
    const graph=await get(graphPath);
    const previous=old.friends.find(row=>row.pairKey===pair)||null;
    requireThat(equal(graph,previous),'friends-canonical-projection-conflict');
    requireThat(expectedRequestRevision===undefined ||
      (previous?.requestRevision??null)===expectedRequestRevision,'friends-command-stale-request');
    let nextRow;
    if(action==='send'){
      requireThat(previous===null||previous.status==='rejected','friends-existing-request-or-relation');
      nextRow={pairKey:pair,members:[actor,recipient],requesterUid:actor,recipientUid:recipient,
        requesterPublicId:simulatePeer?peerId:original,recipientPublicId:simulatePeer?original:peerId,
        requesterName:simulatePeer?profile.displayName:old.profile.displayName,
        recipientName:simulatePeer?old.profile.displayName:profile.displayName,status:'pending',
        requestRevision:old.revision+1};
    }else if(action==='accept'||action==='reject'){
      requireThat(previous&&previous.status==='pending'&&previous.recipientUid===actor&&
        previous.requesterUid===recipient,'friends-not-pending-recipient');
      nextRow={...previous,status:action==='accept'?'accepted':'rejected'};
    }else{
      requireThat(previous&&previous.status==='accepted','friends-not-accepted');
      nextRow=null;
    }
    const next=parseAccount({...old,revision:old.revision+1,
      friends:[...old.friends.filter(row=>row.pairKey!==pair),...(nextRow?[nextRow]:[])]},uid);
    const nextHistory=base+'/accountHistory/'+next.revision;
    requireThat(await get(nextHistory)===null,'friends-history-conflict');
    preserveAccount(old,next);
    // No wallet/task/league writer and no participant identity change.
    requireThat(equal(next.profile,old.profile)&&equal(next.tasks,old.tasks)&&
      equal(next.league,old.league),'friends-unrelated-change');
    tx.set(ref(base+'/account/current'),next);
    tx.set(ref(base+'/accountSources/current'),next);
    tx.set(ref(nextHistory),next);
    if(nextRow)tx.set(ref(graphPath),nextRow);else tx.delete(ref(graphPath));
    return next;
  });
}

/**
 * Unpublished stable direct-purchase rules for the existing DEMO account only.
 * Derive the single new frame from the inventory delta; all writes are tied
 * to its fresh audit and each successor in the atomic transaction.
 * Never install on a real project. Existing base rules remain unchanged.
 */
function generateStoreDirectCandidateRules({store,uid,originalRules}){
  requireDemo(store,uid);
  return generateStoreDirectRules({uid,original:'@DEDA-QA1234',originalRules,ordinary:false});
}
function generateOrdinarySparkStoreRules({store,uid,original,originalRules}){
  const {isOrdinaryCommandStore}=require('./ordinary-google-authority.cjs');
  requireThat(process.env.GCLOUD_PROJECT==='demo-deda-same-home'&&isOrdinaryCommandStore(store),
    'ordinary-spark-store-emulator-only');
  account(uid,'ordinary-google-demo');
  requireThat(typeof original==='string'&&/^@DEDA-[A-HJ-NP-Z2-9]{6}$/.test(original),
    'ordinary-spark-store-original');
  return generateStoreDirectRules({uid,original,originalRules,ordinary:true});
}
function generateStoreDirectRules({uid,original,originalRules,ordinary}){
  const root='deda_lab_uid_authority/'+uid;
  const tail='    match /{document=**} { allow read, write: if false; }';
  requireThat(originalRules.split(tail).length===2,'store-rule-layout');
  const p=path=>'/databases/$(database)/documents/'+path;
  const keyMap=Object.fromEntries(frames.map(frameId=>[frameId,core.eventKey(core.parseReceipt({
    format:1,accountKey:uid,source:'cosmetic-debit-v1',
    sourceId:'stage04-store-frame|'+original+'|'+frameId,kind:'spend',
    delta:{points:0,coins:0,xp:0,earnedDiamonds:-1}},uid,ordinary?'ordinary-google-demo':'lab-uid'))]));
  const u=JSON.stringify(uid),o=JSON.stringify(original);
  let rule=
    '    function stRoot() { return '+p(root)+'; }\n'+
    '    function stInv() { return '+p(root+'/inventory/current')+'; }\n'+
    '    function stSource() { return '+p(root+'/inventorySources/current')+'; }\n'+
    '    function stWallet() { return '+p(root+'/wallet/current')+'; }\n'+
    '    function stGift() { return '+p('deda_diamond_gift_balances/'+original)+'; }\n'+
    '    function stPersonal() { return '+p('deda_gm_personal_diamond_wallets/'+uid)+'; }\n'+
    '    function stNative() { return '+p('deda_native_account_cosmetics/'+original)+'; }\n'+
    '    function stAccount() { return '+p(root+'/account/current')+'; }\n'+
    '    function stHistory(rev) { return '+p(root+'/inventoryHistory/$(rev)')+'; }\n'+
    '    function stAudit(id) { return '+p(root+'/framePurchases/$(id)')+'; }\n'+
    '    function stPairReceipt(id) { return '+p('deda_lab_frame_receipts/'+original+'/frames/$(id)')+'; }\n'+
    '    function stPairOwner(id) { return '+p('deda_lab_owned_frames/'+original+'/frames/$(id)')+'; }\n'+
    '    function stReceipt(key) { return '+p(root+'/receipts/$(key)')+'; }\n'+
    '    function stEvent(key) { return '+p(root+'/events/$(key)')+'; }\n'+
    '    function stKeys() { return '+JSON.stringify(keyMap)+'; }\n'+
    '    function stFrame() { return getAfter(stInv()).data.frames.removeAll(get(stInv()).data.frames)[0].frameId; }\n'+
    '    function stA() { return getAfter(stAudit(stFrame())).data; }\n'+
    '    function stNew() { return owner('+u+') && stFrame() in stKeys() && !exists(stAudit(stFrame())) && stA().frameId == stFrame(); }\n'+
    '    function stW() { return get(stWallet()).data; }\n'+
    '    function stMoney(v) { return v is int && v >= 0 && v <= 9007199254740990; }\n'+
    '    function stTime(a) { return timestamp.value(a.createdMs); }\n'+
    '    function stExpectedFrame(a) { return {"frameId":a.frameId,"receipt":{"uid":'+u+',"frameId":a.frameId,"kind":"lab_frame","cost":1000,"createdMs":a.createdMs},"ownership":{"uid":'+u+',"frameId":a.frameId,"receiptId":'+u+' + "_" + a.frameId,"createdMs":a.createdMs}}; }\n'+
    '    function stExpectedPair(a) { return {"publicId":'+o+',"frameId":a.frameId,"kind":"lab_frame","cost":1000,"createdAt":stTime(a)}; }\n'+
    '    function stExpectedOwner(a) { return {"publicId":'+o+',"frameId":a.frameId,"receiptId":'+o+' + "_" + a.frameId,"createdAt":stTime(a)}; }\n'+
    '    function stExpectedReceipt(a) { return {"format":1,"accountKey":'+u+',"source":"cosmetic-debit-v1","sourceId":"stage04-store-frame|" + '+o+' + "|" + a.frameId,"kind":"spend","delta":{"points":0,"coins":0,"xp":0,"earnedDiamonds":0-a.payment.earnedDiamonds}}; }\n'+
    '    function stRole(w) {\n'+
    '      let admin = '+p('admins/'+uid)+'; let access = '+p('admin_entry_access/'+uid)+';\n'+
    '      return w.hasManagerPersonal ? (get(admin).data.get("accountKey","") == "" || get(admin).data.get("accountKey","") == '+u+') ? get(admin).data.role == "general_manager" && get(admin).data.active == true && get(admin).data.status == "active" && get(access).data.accountKey == '+u+' && get(access).data.active == true && get(access).data.status == "active" && get(access).data.accessType == "general_manager_gateway" && get(access).data.allowedRole == "general_manager" : labAdmin() : !exists(admin) && !exists(access) && !exists(stPersonal());\n'+
    '    }\n'+
    '    function stIdentity() {\n'+
    '      let user = get('+p('users/'+uid)+').data; let session = get('+p('deda_sessions/'+uid)+').data; let route = get('+p('deda_share_ids/'+original)+').data;\n'+
    '      return user.accountKey == '+u+' && user.sharePersonalId == '+o+' && session.uid == '+u+' && session.accountKey == '+u+' && route.ownerUid == '+u+' && route.publicId == '+o+' && route.kind == "personal" && route.active == true;\n'+
    '    }\n'+
    // The existing wallet document is a derived cache, not an issuer.
    // Rebuild only from the canonical protected sources before checkout;
    // never trust a client-proposed balance, role or revision.
    '    function stRefresh(w) {\n'+
    '      let progress=get(stRoot()).data; let inv=get(stInv()).data; let account=get(stAccount()).data; let gift=get(stGift()).data;\n'+
    '      return owner('+u+') && w.keys().hasOnly(["format","uid","complete","sourceKind","progressVersion","inventoryRevision","accountRevision","originalId","giftResidual","managerPersonal","hasManagerPersonal"]) && w.format==1 && w.uid=='+u+' && w.complete==true && w.sourceKind=="synthetic-lab-wallet-v1" && w.originalId=='+o+' && account.uid=='+u+' && account.profile.originalId=='+o+' && inv.uid=='+u+' && inv.complete==true && progress.accountKey=='+u+' && w.progressVersion==progress.version && w.inventoryRevision==inv.revision && w.accountRevision==account.revision && gift.publicId=='+o+' && (!gift.keys().hasAny(["ownerUid"]) || gift.ownerUid=='+u+') && w.giftResidual==gift.balance && stMoney(w.giftResidual) && stMoney(w.managerPersonal) && stMoney(progress.balances.earnedDiamonds) && w.giftResidual+w.managerPersonal+progress.balances.earnedDiamonds<=9007199254740990 && w.hasManagerPersonal is bool && (w.hasManagerPersonal ? get(stPersonal()).data.accountKey=='+u+' && get(stPersonal()).data.balance==w.managerPersonal : w.managerPersonal==0) && stRole(w) && stIdentity();\n'+
    '    }\n'+
    '    function stValidAudit(a,id) {\n'+
    '      let w=stW(); let progress=get(stRoot()).data; let e=progress.balances.earnedDiamonds; let pay=a.payment;\n'+
    '      return owner('+u+') && id in stKeys() && stFrame() == id && a.keys().hasOnly(["format","uid","originalId","frameId","cost","payment","progressVersion","eventKey","createdMs"]) && a.format == 1 && a.uid == '+u+' && a.originalId == '+o+' && a.frameId == id && a.cost == 1000 && a.createdMs is int && a.createdMs > 0 && stTime(a) <= request.time + duration.value(5,"s") && stTime(a) >= request.time - duration.value(5,"m") && pay.keys().hasOnly(["earnedDiamonds","giftedDiamonds","managerDiamonds"]) && stMoney(e) && stMoney(w.giftResidual) && stMoney(w.managerPersonal) && w.uid == '+u+' && w.originalId == '+o+' && w.complete == true && w.progressVersion == progress.version && w.inventoryRevision == get(stInv()).data.revision && stMoney(pay.earnedDiamonds) && stMoney(pay.giftedDiamonds) && stMoney(pay.managerDiamonds) && pay.earnedDiamonds + pay.giftedDiamonds + pay.managerDiamonds == 1000 && (w.hasManagerPersonal == true ? pay.managerDiamonds == 1000 && w.managerPersonal >= 1000 : w.hasManagerPersonal == false && w.managerPersonal == 0 && pay.managerDiamonds == 0 && pay.earnedDiamonds == (e >= 1000 ? 1000 : e) && pay.giftedDiamonds <= w.giftResidual) && a.progressVersion == progress.version + (pay.earnedDiamonds > 0 ? 1 : 0) && a.eventKey == (pay.earnedDiamonds > 0 ? stKeys()[id] : null) && stIdentity();\n'+
    '    }\n'+
    '    function stValidInventory(old,n,a) {\n'+
    '      let added=n.frames.removeAll(old.frames);\n'+
    '      return n.diff(old).affectedKeys().hasOnly(["frames","revision"]) && old.uid == '+u+' && old.complete == true && n.revision == old.revision + 1 && stMoney(n.revision) && n.frames.size() == old.frames.size()+1 && n.frames.size() <= '+frames.length+' && n.frames.toSet().hasAll(old.frames.toSet()) && added.size()==1 && added[0] == stExpectedFrame(a) && get(stSource()).data == old && getAfter(stSource()).data == n;\n'+
    '    }\n'+
    '    function stValidWallet(old,n,a) {\n'+
    '      let pay=a.payment; let inv=getAfter(stInv()).data; let gift=get(stGift()).data;\n'+
    '      return old.uid == '+u+' && old.originalId == '+o+' && old.complete == true && old.inventoryRevision+1 == inv.revision && n.diff(old).affectedKeys().hasOnly(["progressVersion","inventoryRevision","giftResidual","managerPersonal"]) && n.progressVersion == a.progressVersion && n.inventoryRevision == inv.revision && n.giftResidual == old.giftResidual-pay.giftedDiamonds && n.managerPersonal == old.managerPersonal-pay.managerDiamonds && stMoney(n.giftResidual) && stMoney(n.managerPersonal) && gift.publicId == '+o+' && gift.balance == old.giftResidual && (pay.earnedDiamonds == 0 || (getAfter(stRoot()).data.version == a.progressVersion && getAfter(stRoot()).data.balances.earnedDiamonds == get(stRoot()).data.balances.earnedDiamonds-pay.earnedDiamonds)) && (pay.giftedDiamonds == 0 || getAfter(stGift()).data.balance == n.giftResidual) && (pay.managerDiamonds == 0 || getAfter(stPersonal()).data.balance == n.managerPersonal);\n'+
    '    }\n'+
    '    match /'+root+'/framePurchases/{id} { allow create: if stValidAudit(request.resource.data,id); }\n'+
    '    match /'+root+'/inventory/current { allow update: if stNew() && stValidInventory(resource.data,request.resource.data,stA()); }\n'+
    '    match /'+root+'/inventorySources/current { allow update: if stNew() && resource.data == get(stInv()).data && request.resource.data == getAfter(stInv()).data && !exists(stHistory(request.resource.data.revision)) && getAfter(stHistory(request.resource.data.revision)).data == request.resource.data; }\n'+
    '    match /'+root+'/inventoryHistory/{rev} { allow create: if stNew() && request.resource.data == getAfter(stInv()).data && rev == string(request.resource.data.revision) && !get(stNative()).data.ownedFrames.hasAny([stFrame()]) && getAfter(stNative()).data.ownedFrames.hasAll([stFrame()]); }\n'+
    '    match /deda_native_account_cosmetics/'+original+' { allow get: if owner('+u+'); allow update: if stNew() && resource.data.originalId == '+o+' && resource.data.pendingFrames.size()==0 && resource.data.ownedFrames.size()==get(stInv()).data.frames.size() && request.resource.data.diff(resource.data).affectedKeys().hasOnly(["ownedFrames","updatedAt"]) && request.resource.data.ownedFrames == resource.data.ownedFrames.concat([stFrame()]) && request.resource.data.updatedAt == stTime(stA()) && !exists(stPairReceipt(stFrame())) && getAfter(stPairReceipt(stFrame())).data == stExpectedPair(stA()); }\n'+
    '    match /deda_lab_frame_receipts/'+original+'/frames/{id} { allow create: if stNew() && id == stFrame() && request.resource.data == stExpectedPair(stA()) && !exists(stPairOwner(id)) && getAfter(stPairOwner(id)).data == stExpectedOwner(stA()); }\n'+
    '    match /deda_lab_owned_frames/'+original+'/frames/{id} { allow create: if stNew() && id == stFrame() && request.resource.data == stExpectedOwner(stA()) && stW().inventoryRevision == get(stInv()).data.revision && getAfter(stWallet()).data.inventoryRevision == getAfter(stInv()).data.revision && get(stAccount()).data.profile.originalId == '+o+' && get(stAccount()).data.uid == '+u+' && get(stAccount()).data.revision == stW().accountRevision; }\n'+
    '    match /'+root+'/wallet/current { allow get: if owner('+u+'); allow create: if stRefresh(request.resource.data); allow update: if (request.resource.data.inventoryRevision == get(stInv()).data.revision ? stRefresh(request.resource.data) && request.resource.data.progressVersion >= resource.data.progressVersion && request.resource.data.inventoryRevision >= resource.data.inventoryRevision && request.resource.data.accountRevision >= resource.data.accountRevision : stNew() && stValidWallet(resource.data,request.resource.data,stA())); }\n'+
    '    match /'+root+' { allow update: if stNew() && stA().payment.earnedDiamonds > 0 && resource.data.accountKey == '+u+' && request.resource.data.diff(resource.data).affectedKeys().hasOnly(["version","balances"]) && request.resource.data.version == resource.data.version+1 && request.resource.data.version == stA().progressVersion && request.resource.data.balances.diff(resource.data.balances).affectedKeys().hasOnly(["earnedDiamonds"]) && request.resource.data.balances.earnedDiamonds == resource.data.balances.earnedDiamonds-stA().payment.earnedDiamonds && stMoney(request.resource.data.balances.earnedDiamonds) && !exists(stReceipt(stA().eventKey)) && getAfter(stReceipt(stA().eventKey)).data == stExpectedReceipt(stA()); }\n'+
    '    match /'+root+'/receipts/{key} { allow create: if stNew() && key == stA().eventKey && stA().payment.earnedDiamonds > 0 && request.resource.data == stExpectedReceipt(stA()) && !exists(stEvent(key)) && getAfter(stEvent(key)).data.receipt == request.resource.data; }\n'+
    '    match /'+root+'/events/{key} { allow create: if stNew() && key == stA().eventKey && stA().payment.earnedDiamonds > 0 && request.resource.data == {"format":1,"accountKey":'+u+',"eventKey":key,"receipt":stExpectedReceipt(stA()),"receiptId":key,"appliedVersion":stA().progressVersion,"afterBalances":getAfter(stRoot()).data.balances,"createdAt":stTime(stA())}; }\n'+
    '    match /deda_diamond_gift_balances/'+original+' { allow get: if owner('+u+'); allow update: if stNew() && stA().payment.giftedDiamonds > 0 && resource.data.publicId == '+o+' && resource.data.balance == stW().giftResidual && request.resource.data.diff(resource.data).affectedKeys().hasOnly(["balance","updatedAt"]) && request.resource.data.balance == resource.data.balance-stA().payment.giftedDiamonds && stMoney(request.resource.data.balance) && request.resource.data.updatedAt == stTime(stA()); }\n'+
    '    match /deda_gm_personal_diamond_wallets/'+uid+' { allow get: if owner('+u+'); allow update: if stNew() && stA().payment.managerDiamonds == 1000 && resource.data.accountKey == '+u+' && resource.data.balance == stW().managerPersonal && request.resource.data.diff(resource.data).affectedKeys().hasOnly(["balance","updatedAt"]) && request.resource.data.balance == resource.data.balance-1000 && stMoney(request.resource.data.balance) && request.resource.data.updatedAt == stTime(stA()); }\n';
  if(ordinary){
    const replace=(old,next)=>{
      requireThat(rule.split(old).length===2,'ordinary-spark-store-rule-anchor');
      rule=rule.replace(old,()=>next);
    };
    rule=rule.replaceAll('owner('+u+')','ordinaryGoogleLabPrincipal('+u+')');
    // The mandatory frame audit proves the ordinary registry, session,
    // account and canonical route once. Other writes link to that audit.
    const identityStart=rule.indexOf('      let user = ');
    const identityEnd=rule.indexOf('    }\n',identityStart);
    requireThat(identityStart>=0&&identityEnd>identityStart,'ordinary-spark-store-identity-anchor');
    rule=rule.slice(0,identityStart)+
      '      let route = get('+p('deda_share_ids/'+original)+').data;\n'+
      '      return admittedOrdinaryGoogleHome('+u+') && get('+p('deda_google_original_ids/'+uid)+').data.publicId=='+o+
      ' && route.ownerUid=='+u+' && route.publicId=='+o+' && route.kind=="personal" && route.active==true;\n'+
      rule.slice(identityEnd);
    replace(' && stRole(w) && stIdentity();',
      ' && w.hasManagerPersonal == false && w.managerPersonal == 0 && stIdentity();');
    const roleStart=rule.indexOf('      return w.hasManagerPersonal ?');
    const roleEnd=rule.indexOf('\n',roleStart);
    requireThat(roleStart>=0&&roleEnd>roleStart,'ordinary-spark-role-anchor');
    rule=rule.slice(0,roleStart)+'      return w.hasManagerPersonal == false && w.managerPersonal == 0 && !exists(admin);'+rule.slice(roleEnd);
    replace('(!gift.keys().hasAny(["ownerUid"]) || gift.ownerUid=='+u+')','gift.ownerUid=='+u);
    rule=rule.split('\n').filter(line=>!line.startsWith('    match /deda_gm_personal_diamond_wallets/')).join('\n');
  }
  // Check role on a required write with otherwise few lookups.
  const marker='request.resource.data == stExpectedPair(stA()) && !exists(stPairOwner(id))';
  requireThat(rule.split(marker).length===2,'store-rule-role-layout');
  return originalRules.replace(tail,()=>rule.replace(marker,
    'request.resource.data == stExpectedPair(stA()) && stRole(stW()) && !exists(stPairOwner(id))')+tail);
}

// Publish a compatible title for the existing task. The original completion
// and reward ledger still determines the award, using the same task/day key.
async function publishLabDailyTasks({store,uid,nowMs}){
  requireDemo(store,uid);
  const {publishDueDailySlots}=require('./deda_daily_task_publisher.js');
  return publishDueDailySlots(store.db,nowMs,{authorizePreview:async (tx,preview,slotId)=>{
    if(preview.createdByUid!==uid || preview.updatedByUid!==uid ||
      preview.action!==slotId || preview.targetCount!==1 ||
      preview.rewardUnit!=='points' || preview.rewardAmount!==5 ||
      preview.titleAr.trim()!==preview.titleAr)return false;
    const admin=(await tx.get(store.db.doc('admins/'+uid))).data();
    if(admin?.uid!==uid || admin.email!=='deda-qa-test@example.com' ||
      admin.role!=='general_manager' || admin.active!==true ||
      admin.status!=='active' || !/^9647[0-9]{9}$/.test(admin.accountKey??''))return false;
    const auditPath='admin_audit/task_admin_daily_schedule_previews_preview_'+slotId+'_'+preview.revision;
    const [gateway,audit]=await Promise.all([
      tx.get(store.db.doc('admin_entry_access/'+admin.accountKey)),
      tx.get(store.db.doc(auditPath)),
    ]);
    const g=gateway.data(),a=audit.data();
    return g?.adminUid===uid && g.accountKey===admin.accountKey && g.active===true &&
      g.status==='active' && g.accessType==='general_manager_gateway' &&
      g.allowedRole==='general_manager' && a?.adminUid===uid &&
      a.adminRole==='general_manager' && a.action==='daily_schedule_preview_prepared' &&
      a.sourceCollection==='admin_daily_schedule_previews' && a.sourceId==='preview_'+slotId &&
      a.revision===preview.revision && a.slotId===slotId &&
      preview.updatedAt?.isEqual?.(a.createdAt)===true &&
      ['action','titleAr','titleEn','targetCount','rewardUnit','rewardAmount','url']
        .every(field=>a.after?.[field]===preview[field]);
  }});
}

// 01 inter-section bridge: publish the existing weekly XP projection atomically
// with the task account revision, not a second award or a client score writer.
// Only the same demo owner and previously proven synthetic peer are allowed.
async function stageTaskLeaguePublication(tx,uid,old,next,nowMs){
  if(nowMs<ORIGIN)return ()=>{};
  requireThat(old.profile.originalId==='@DEDA-QA1234'&&next.profile.originalId===old.profile.originalId,
    'task-league-owner-conflict');
  const start=ORIGIN+Math.floor((nowMs-ORIGIN)/WEEK_MS)*WEEK_MS,weekId=baghdadDay(start);
  const cutoff=start+WEEK_MS-6*3600000,path='deda_weekly_direct_weeks/'+weekId;
  const id=old.profile.originalId,peer='@DEDA-QA5678';
  const proof=await tx.get(path),records=await tx.list(path+'/scores',3);
  const keysFor=a=>a.league.find(r=>r.weekId===weekId)?.claimedKeys??[];
  const rowsFor=a=>a.tasks.filter(r=>r.claimedMs!==null&&r.claimedMs>=start&&r.claimedMs<cutoff)
    .sort((a,b)=>a.claimedMs-b.claimedMs||a.claimKey.localeCompare(b.claimKey));
  const oldRows=rowsFor(old),nextRows=rowsFor(next),oldKeys=keysFor(old),nextKeys=keysFor(next);
  requireThat(equal(oldRows.map(r=>r.claimKey).sort(),oldKeys)&&
    equal(nextRows.map(r=>r.claimKey).sort(),nextKeys),'task-league-claims-conflict');
  let peers=[];
  if(proof===null){
    // Never invent an empty competition if score documents already exist.
    requireThat(records.length===0&&oldKeys.length===0,'task-league-proof-missing');
  }else{
    exact(proof,['format','synthetic','complete','ownerUid','weekId','accountRevision','rows']);
    requireThat(proof.format===1&&proof.synthetic===true&&proof.complete===true&&
      proof.ownerUid===uid&&proof.weekId===weekId&&Number.isSafeInteger(proof.accountRevision)&&
      proof.accountRevision>0&&proof.accountRevision<=old.revision&&
      Array.isArray(proof.rows)&&proof.rows.length<=2&&proof.rows.length===records.length,
      'task-league-proof-conflict');
    const seen=new Set();
    for(const row of proof.rows){
      exact(row,['publicId','ownerUid','activeId','displayName','claimedKeys','reachedMs']);
      const own=row.publicId===id,k=row.claimedKeys,s=records.find(r=>r.id===row.publicId)?.data;
      requireThat(!seen.has(row.publicId)&&
        (own?row.ownerUid===uid&&row.activeId===old.profile.activeId&&row.displayName===old.profile.displayName:
          row.publicId===peer&&row.ownerUid==='synthetic-peer-001'&&row.activeId===peer&&name(row.displayName))&&
        Array.isArray(k)&&k.length>=1&&k.length<=56&&new Set(k).size===k.length&&
        k.every(v=>{if(typeof v!=='string')return false;const [d,t,...rest]=v.split('|');
          return rest.length===0&&realDay(d)&&taskIds.has(t)&&Date.parse(d+'T09:00:00Z')>=start&&Date.parse(d+'T09:00:00Z')<cutoff;})&&
        stamp(row.reachedMs)&&row.reachedMs>=start&&row.reachedMs<cutoff&&
        s&&s.weekId===weekId&&s.publicId===row.publicId&&s.displayName===row.displayName&&
        s.weekStart?.toMillis?.()===start&&s.updatedAt?.toMillis?.()===row.reachedMs&&
        s.completedTasks===k.length&&s.weeklyXp===20*k.length&&equal(s.claimedKeys,k)&&k.includes(s.lastClaimKey)&&
        (!own||(equal(k,oldKeys)&&row.reachedMs===oldRows.at(-1)?.claimedMs&&s.lastClaimKey===oldRows.at(-1)?.claimKey)),
        'task-league-score-conflict');
      seen.add(row.publicId);
      if(!own)peers.push(row);
    }
    requireThat(seen.has(id)===(oldKeys.length>0),'task-league-owner-score-missing');
  }
  const {Timestamp}=require('firebase-admin/firestore');
  const last=nextRows.at(-1),rows=[...peers];
  if(last)rows.unshift({publicId:id,ownerUid:uid,activeId:next.profile.activeId,
    displayName:next.profile.displayName,claimedKeys:nextKeys,reachedMs:last.claimedMs});
  return ()=>{
    tx.set(path,{format:1,synthetic:true,complete:true,ownerUid:uid,weekId,accountRevision:next.revision,rows});
    // A completion without a claim or a claim during the freeze never changes XP.
    if(last&&!equal(oldKeys,nextKeys))tx.set(path+'/scores/'+id,{weekId,weekStart:Timestamp.fromMillis(start),
      publicId:id,displayName:next.profile.displayName,claimedKeys:nextKeys,lastClaimKey:last.claimKey,
      completedTasks:nextKeys.length,weeklyXp:nextKeys.length*20,updatedAt:Timestamp.fromMillis(last.claimedMs)});
  };
}

// 04/06 trusted synthetic candidate; no callable or client award authority.
// Completion evidence must already exist in the SAME protected account snapshot.
const ordinaryTaskPermit=Symbol('ordinary-task-emulator');
const allowedOrdinaryTaskActions=new Set(['login','quiz_open','answer']);
function dailyTaskScope(store,uid,permit){
  if(permit===ordinaryTaskPermit){
    const {isOrdinaryCommandStore}=require('./ordinary-google-authority.cjs');
    requireThat(process.env.GCLOUD_PROJECT==='demo-deda-same-home'&&isOrdinaryCommandStore(store),
      'ordinary-task-demo-only');
    account(uid,'ordinary-google-demo');
    return 'ordinary-google-demo';
  }
  requireDemo(store,uid);
  return 'lab-uid';
}
async function checkOrdinaryTaskOwner(tx,uid,view){
  const id=view.profile.originalId;
  const [session,user,registry,route,admin]=await Promise.all([
    'deda_sessions/'+uid,'users/'+uid,'deda_google_original_ids/'+uid,
    'deda_share_ids/'+id,'admins/'+uid,
  ].map(p=>tx.get(p)));
  requireThat(session?.uid===uid&&session.accountKey==='google:'+uid&&
    user?.accountType==='user'&&user.authMethod==='google.com'&&
    user.accountKey==='google:'+uid&&user.sharePersonalId===id&&
    registry?.publicId===id&&route?.ownerUid===uid&&route.publicId===id&&
    route.kind==='personal'&&route.active===true&&admin===null,
    'ordinary-task-owner-unproven');
}
async function claimDailyTaskCandidate({store,uid,taskId=null,nowMs,permit}){
  const scope=dailyTaskScope(store,uid,permit);
  requireThat(scope==='lab-uid'||taskId===null,'ordinary-task-evidence-held');
  requireThat(stamp(nowMs)&&(taskId===null||taskIds.has(taskId)),'daily-task-input');
  const {Timestamp}=require('firebase-admin/firestore');
  const dayId=baghdadDay(nowMs),sourceId=taskId===null?'daily_login|'+dayId:'task|'+dayId+'|'+taskId;
  const receipt=core.parseReceipt({format:1,accountKey:uid,source:'task-claim-v1',sourceId,
    kind:'award',delta:{points:taskId===null?10:5,coins:taskId===null?0:10,xp:taskId===null?0:20,earnedDiamonds:0}},uid,scope);
  const eventKey=core.eventKey(receipt),base='deda_lab_uid_authority/'+uid;
  return store.runTransaction(async tx=>{
    const state=parseState(await tx.get(base),uid,scope);
    const old=await taskAccount(tx,base,uid,scope);
    const saved=await tx.get(base+'/receipts/'+eventKey),event=await tx.get(base+'/events/'+eventKey);
    const loginPath=base+'/dailyLogin/'+dayId,login=taskId===null?await tx.get(loginPath):null;
    const row=taskId===null?null:old.tasks.find(r=>r.claimKey===dayId+'|'+taskId);
    if(taskId!==null)requireThat(row&&row.completedMs<=nowMs,'daily-task-not-completed');
    if(event!==null){
      requireThat(saved&&core.sameEvent(core.parseReceipt(saved,uid,scope),receipt)&&
        event.eventKey===eventKey&&event.accountKey===uid&&event.receiptId===eventKey&&
        core.sameEvent(core.parseReceipt(event.receipt,uid,scope),receipt)&&
        Number.isSafeInteger(event.appliedVersion)&&event.appliedVersion<=state.version&&
        event.appliedVersion>0,'daily-task-receipt-conflict');
      requireThat(taskId===null?login&&login.uid===uid&&login.dayId===dayId&&
        login.eventKey===eventKey&&login.progressVersion===event.appliedVersion&&
        stamp(login.claimedMs)&&baghdadDay(login.claimedMs)===dayId:row.claimedMs!==null,
        'daily-task-partial-claim');
      return {replayed:true,state,view:old};
    }
    requireThat(saved===null&&(taskId===null?login===null:row.claimedMs===null),'daily-task-partial-claim');
    const nextState=core.applyEvent(state,receipt,scope);
    let next=old,writeLeague=()=>{};
    if(taskId!==null){
      const tasks=old.tasks.map(r=>r.claimKey===row.claimKey?{...r,claimedMs:nowMs}:r);
      const league=old.league.map(r=>({...r,claimedKeys:[...r.claimedKeys]}));
      const origin=ORIGIN,begin=origin+Math.floor((nowMs-origin)/WEEK_MS)*WEEK_MS;
      if(nowMs>=origin&&nowMs<begin+WEEK_MS-6*3600000){
        const id=baghdadDay(begin);
        let score=league.find(r=>r.weekId===id);
        if(!score){score={weekId:id,claimedKeys:[],completedTasks:0,weeklyXp:0};league.push(score);}
        requireThat(!score.claimedKeys.includes(row.claimKey),'daily-task-league-conflict');
        score.claimedKeys.push(row.claimKey);score.completedTasks++;score.weeklyXp+=20;
      }
      next=parseAccount({...old,revision:old.revision+1,tasks,league},uid);
      preserveAccount(old,next);
      requireThat(await tx.get(base+'/accountHistory/'+next.revision)===null,'daily-task-history-conflict');
      writeLeague=await stageTaskLeaguePublication(tx,uid,old,next,nowMs);
    }
    tx.set(base+'/receipts/'+eventKey,receipt);
    tx.set(base+'/events/'+eventKey,{format:1,accountKey:uid,eventKey,receipt,receiptId:eventKey,
      appliedVersion:nextState.version,afterBalances:nextState.balances,createdAt:Timestamp.fromMillis(nowMs)});
    tx.set(base,{...nextState});
    if(taskId===null)tx.set(loginPath,{uid,dayId,claimedMs:nowMs,eventKey,progressVersion:nextState.version});
    else{
      tx.set(base+'/accountSources/current',next);tx.set(base+'/account/current',next);
      tx.set(base+'/accountHistory/'+next.revision,next);
      writeLeague();
    }
    return {replayed:false,state:nextState,view:next};
  });
}

// 04/06 request transport. Only this DEMO worker consumes immutable requests;
// client requests never contain balances, reward amounts or account revisions.
const dailyActions=new Set(['complete','claim','login','quiz_open','answer','ad_task','ad_diamonds']);
function dailyCommandId(dayId,action,target){
  requireThat(realDay(dayId)&&dailyActions.has(action)&&typeof target==='string'&&/^[a-z0-9_]{1,96}$/.test(target),'task-command-key');
  return dayId+'__'+action+'__'+target;
}
async function taskAccount(tx,base,uid,scope='lab-uid'){
  const old=parseAccount(await tx.get(base+'/account/current'),uid,scope);
  const source=await tx.get(base+'/accountSources/current');
  const history=await tx.get(base+'/accountHistory/'+old.revision);
  if(scope==='ordinary-google-demo'){
    await checkOrdinaryTaskOwner(tx,uid,old);
    // Fresh Google enrollment creates the existing empty version-one view.
    // Login/quiz do not edit that view or invent its mirrors. Nonempty or
    // partially mirrored profiles must have exact, existing history.
    if(source===null&&history===null&&old.revision===1&&
        old.tasks.length===0&&old.friends.length===0&&old.league.length===0&&
        old.profile.activeId===old.profile.originalId&&old.profile.fixedColor===null){
      return old;
    }
  }
  requireThat(equal(parseAccount(source,uid,scope),old)&&equal(history,old),
    'daily-task-history-conflict');
  return old;
}
async function taskAccountNext(tx,base,old,next){
  preserveAccount(old,next);
  requireThat(await tx.get(base+'/accountHistory/'+next.revision)===null,'daily-task-history-conflict');
  return ()=>{tx.set(base+'/accountSources/current',next);tx.set(base+'/account/current',next);
    tx.set(base+'/accountHistory/'+next.revision,next);};
}
async function completeDailyTaskCandidate({store,uid,taskId,nowMs}){
  requireDemo(store,uid);requireThat(taskIds.has(taskId)&&stamp(nowMs),'daily-task-input');
  const base='deda_lab_uid_authority/'+uid,dayId=baghdadDay(nowMs),claimKey=dayId+'|'+taskId;
  return store.runTransaction(async tx=>{
    const old=await taskAccount(tx,base,uid);
    const state=parseState(await tx.get(base),uid,'lab-uid');
    const row=old.tasks.find(r=>r.claimKey===claimKey);
    if(row)return {replayed:true,state,view:old};
    if(taskId==='traffic_skills'){
      const quiz=await tx.get(base+'/dailyQuiz/'+dayId);
      requireThat(quiz&&quiz.uid===uid&&quiz.dayId===dayId&&quiz.questionIds.length===5&&
        quiz.questionIds.every(q=>Object.hasOwn(quiz.answers,q)),'quiz-five-answers-required');
    }
    const next=parseAccount({...old,revision:old.revision+1,tasks:[...old.tasks,
      {claimKey,dayId,taskId,completedMs:nowMs,claimedMs:null}]},uid);
    const write=await taskAccountNext(tx,base,old,next);
    const writeLeague=await stageTaskLeaguePublication(tx,uid,old,next,nowMs);
    // No wallet write or reward for a completion signal. Refresh only the proof revision.
    write();writeLeague();return {replayed:false,state,view:next};
  });
}
function quizCatalog(catalog){
  requireThat(catalog&&catalog.format===1&&catalog.count===100&&catalog.answers&&
    Object.keys(catalog.answers).length===100&&Object.entries(catalog.answers).every(([q,v])=>
      /^[a-z0-9_]{1,96}$/.test(q)&&Number.isInteger(v)&&v>=0&&v<=3),'quiz-catalog-invalid');
  return catalog.answers;
}
async function openDailyQuizCandidate({store,uid,ids,nowMs,catalog,permit}){
  const scope=dailyTaskScope(store,uid,permit),answers=quizCatalog(catalog);
  requireThat(Array.isArray(ids)&&ids.length===5&&ids.every(q=>Object.hasOwn(answers,q))&&
    new Set(ids.map(q=>q.replace(/_v[2-5]$/,''))).size===5,'quiz-five-distinct-topics');
  const base='deda_lab_uid_authority/'+uid,dayId=baghdadDay(nowMs),path=base+'/dailyQuiz/'+dayId;
  return store.runTransaction(async tx=>{
    await taskAccount(tx,base,uid,scope);
    const state=parseState(await tx.get(base),uid,scope),old=await tx.get(path);
    const history=await tx.get(base+'/quizCycles/current');
    if(old){validateQuiz(old,uid,dayId,answers);return {replayed:true,state,quiz:old};}
    const bases=[...new Set(Object.keys(answers).map(q=>q.replace(/_v[2-5]$/,'')))];
    const seen=history?.seen??[];
    requireThat(history===null||(history.uid===uid&&Array.isArray(seen)&&new Set(seen).size===seen.length&&
      seen.every(q=>bases.includes(q))),'quiz-seen-cycle-conflict');
    const chosen=ids.map(q=>q.replace(/_v[2-5]$/,'')),unseen=bases.filter(q=>!seen.includes(q));
    requireThat(unseen.length>=5?chosen.every(q=>unseen.includes(q)):unseen.every(q=>chosen.includes(q)),'quiz-seen-cycle-regression');
    const nextSeen=unseen.length>=5?[...seen,...chosen]:chosen.filter(q=>!unseen.includes(q));
    const quiz={format:1,uid,dayId,questionIds:[...ids],answers:{},correctIds:[]};
    tx.set(base+'/quizCycles/current',{uid,seen:nextSeen});tx.set(path,quiz);return {replayed:false,state,quiz};
  });
}
function validateQuiz(q,uid,dayId,catalog){
  exact(q,['format','uid','dayId','questionIds','answers','correctIds']);
  requireThat(q.format===1&&q.uid===uid&&q.dayId===dayId&&Array.isArray(q.questionIds)&&q.questionIds.length===5&&
    new Set(q.questionIds.map(id=>id.replace(/_v[2-5]$/,''))).size===5&&q.questionIds.every(id=>Object.hasOwn(catalog,id))&&
    q.answers&&typeof q.answers==='object'&&!Array.isArray(q.answers)&&Object.keys(q.answers).length<=5&&
    Object.entries(q.answers).every(([id,v])=>q.questionIds.includes(id)&&Number.isInteger(v)&&v>=0&&v<=3)&&
    Array.isArray(q.correctIds)&&new Set(q.correctIds).size===q.correctIds.length&&
    equal([...q.correctIds].sort(),Object.keys(q.answers).filter(id=>q.answers[id]===catalog[id]).sort()),'quiz-source-conflict');
}
async function extraDailyRewardCandidate({store,uid,action,target,choice,nowMs,catalog,commandId,permit}){
  const scope=dailyTaskScope(store,uid,permit);
  requireThat(scope==='lab-uid'||action==='answer','ordinary-task-evidence-held');
  const base='deda_lab_uid_authority/'+uid,dayId=baghdadDay(nowMs),dailyPath=base+'/dailyAwards/'+dayId;
  return store.runTransaction(async tx=>{
    const state=parseState(await tx.get(base),uid,scope),account=await taskAccount(tx,base,uid,scope);
    const oldDaily=await tx.get(dailyPath),daily=oldDaily??{format:1,uid,dayId,awards:{},diamondViews:0};
    const historyPath=base+'/taskAwardHistory/current',history=await tx.get(historyPath)??{format:1,uid,rows:[]};
    requireThat(history.format===1&&history.uid===uid&&Array.isArray(history.rows)&&history.rows.length<=600&&
      new Set(history.rows.map(r=>r.sourceId)).size===history.rows.length,'task-award-history-conflict');
    exact(daily,['format','uid','dayId','awards','diamondViews']);
    requireThat(daily.format===1&&daily.uid===uid&&daily.dayId===dayId&&daily.awards&&
      typeof daily.awards==='object'&&!Array.isArray(daily.awards)&&Number.isInteger(daily.diamondViews)&&
      daily.diamondViews>=0&&daily.diamondViews<=5,'daily-awards-conflict');
    const today=history.rows.filter(r=>typeof r.sourceId==='string'&&r.sourceId.split('|')[1]===dayId);
    requireThat(equal(today.map(r=>r.sourceId).sort(),Object.keys(daily.awards).sort())&&
      today.every(({sourceId,...row})=>equal(row,daily.awards[sourceId]))&&
      daily.diamondViews===today.filter(r=>r.sourceId.startsWith('diamond_ad|')).length,'task-award-history-conflict');
    let quiz=null,proof=null,proofPath=null,sourceId,source='task-claim-v1',delta={points:0,coins:0,xp:0,earnedDiamonds:0};
    if(action==='answer'){
      const answers=quizCatalog(catalog);quiz=await tx.get(base+'/dailyQuiz/'+dayId);
      requireThat(quiz!==null,'quiz-not-opened');validateQuiz(quiz,uid,dayId,answers);
      requireThat(quiz.questionIds.includes(target)&&Number.isInteger(choice)&&choice>=0&&choice<=3,'quiz-answer-invalid');
      if(Object.hasOwn(quiz.answers,target)){
        const correct=quiz.answers[target]===answers[target];
        if(correct){
          const r=core.parseReceipt({format:1,accountKey:uid,source:'task-claim-v1',sourceId:'traffic_answer|'+dayId+'|'+target,
            kind:'award',delta:{points:5,coins:0,xp:0,earnedDiamonds:0}},uid,scope);
          const key=core.eventKey(r),saved=await tx.get(base+'/receipts/'+key),event=await tx.get(base+'/events/'+key);
          requireThat(saved&&event&&core.sameEvent(core.parseReceipt(saved,uid,scope),r)&&
            event.eventKey===key&&event.accountKey===uid&&event.appliedVersion>0&&event.appliedVersion<=state.version&&
            core.sameEvent(core.parseReceipt(event.receipt,uid,scope),r)&&daily.awards[r.sourceId]?.eventKey===key,
            'daily-extra-receipt-conflict');
        }
        return {replayed:true,state,quiz,daily,awarded:correct};
      }
      // First answer is immutable even when incorrect; retry cannot buy a second guess.
      quiz={...quiz,answers:{...quiz.answers,[target]:choice},correctIds:[...quiz.correctIds]};
      if(choice!==answers[target]){tx.set(base+'/dailyQuiz/'+dayId,quiz);return {replayed:false,state,quiz,daily,awarded:false};}
      quiz.correctIds.push(target);sourceId='traffic_answer|'+dayId+'|'+target;delta.points=5;
    }else{
      requireThat(action==='ad_task'||action==='ad_diamonds','daily-extra-action');
      if(action==='ad_task'){
        requireThat(taskIds.has(target)&&account.tasks.some(r=>r.claimKey===dayId+'|'+target&&r.claimedMs!==null),'ad-task-reward-not-claimed');
        sourceId='rewarded_ad|'+dayId+'|'+target;delta.points=5;
      }else{
        requireThat(/^diamond_[a-z0-9]{1,64}$/.test(target),'diamond-slot-invalid');
        sourceId='diamond_ad|'+dayId+'|'+target;source='rewarded-ad-v1';delta.earnedDiamonds=3;
      }
      proofPath=base+'/adProofs/'+commandId;proof=await tx.get(proofPath);
    }
    const receipt=core.parseReceipt({format:1,accountKey:uid,source,sourceId,kind:'award',delta},uid,scope);
    const eventKey=core.eventKey(receipt),saved=await tx.get(base+'/receipts/'+eventKey),event=await tx.get(base+'/events/'+eventKey);
    if(event){
      requireThat(saved&&core.sameEvent(core.parseReceipt(saved,uid,scope),receipt)&&
        event.eventKey===eventKey&&event.accountKey===uid&&event.appliedVersion<=state.version&&event.appliedVersion>0&&
        core.sameEvent(core.parseReceipt(event.receipt,uid,scope),receipt)&&daily.awards[sourceId]?.eventKey===eventKey,'daily-extra-receipt-conflict');
      return {replayed:true,state,quiz,daily,awarded:true};
    }
    requireThat(saved===null&&!Object.hasOwn(daily.awards,sourceId),'daily-extra-partial-receipt');
    let usePath=null;
    if(proofPath){
      // Proof is written ONLY by a trusted verifier, not by SDK callbacks or requests.
      requireThat(proof&&proof.format===1&&proof.uid===uid&&proof.dayId===dayId&&proof.commandId===commandId&&
        proof.action===action&&proof.target===target&&proof.verified===true&&proof.consumedBy===null&&
        typeof proof.transactionId==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(proof.transactionId)&&
        stamp(proof.verifiedMs)&&proof.verifiedMs<=nowMs&&baghdadDay(proof.verifiedMs)===dayId,'trusted-ad-proof-required');
      if(action==='ad_diamonds')requireThat(daily.diamondViews<5,'diamond-daily-limit');
      usePath=base+'/adProofUses/'+proof.transactionId;
      requireThat(await tx.get(usePath)===null,'ad-provider-transaction-reused');
    }
    const nextState=core.applyEvent(state,receipt,scope);
    const nextDaily={...daily,awards:{...daily.awards,[sourceId]:{eventKey,createdMs:nowMs,points:delta.points,
      diamonds:delta.earnedDiamonds,progressVersion:nextState.version}},diamondViews:daily.diamondViews+(action==='ad_diamonds'?1:0)};
    const {Timestamp}=require('firebase-admin/firestore');
    tx.set(base+'/receipts/'+eventKey,receipt);tx.set(base+'/events/'+eventKey,{format:1,accountKey:uid,eventKey,receipt,
      receiptId:eventKey,appliedVersion:nextState.version,afterBalances:nextState.balances,createdAt:Timestamp.fromMillis(nowMs)});
    tx.set(base,{...nextState});tx.set(dailyPath,nextDaily);
    tx.set(historyPath,{format:1,uid,rows:[...history.rows,{sourceId,...nextDaily.awards[sourceId]}].slice(-600)});
    if(quiz)tx.set(base+'/dailyQuiz/'+dayId,quiz);
    if(proofPath){
      tx.set(proofPath,{...proof,consumedBy:eventKey});
      tx.set(usePath,{uid,transactionId:proof.transactionId,commandId,eventKey});
    }
    return {replayed:false,state:nextState,quiz,daily:nextDaily,awarded:true};
  });
}
async function executeDailyTaskCommandCandidate({store,uid,commandId,nowMs,catalog,permit}){
  const scope=dailyTaskScope(store,uid,permit);
  requireThat(stamp(nowMs)&&typeof commandId==='string'&&
    /^20[0-9]{2}-[0-9]{2}-[0-9]{2}__[a-z_]+__[a-z0-9_]{1,96}$/.test(commandId),'task-command-clock');
  const base='deda_lab_uid_authority/'+uid,path=base+'/taskCommands/'+commandId,ackPath=base+'/taskResponses/'+commandId;
  const cmd=await store.runTransaction(async tx=>{
    if(scope==='ordinary-google-demo')await taskAccount(tx,base,uid,scope);
    return tx.get(path);
  });
  requireThat(cmd!==null,'task-command-missing');
  exact(cmd,['format','uid','dayId','action','target','choice','selection','createdAt']);
  requireThat(cmd.format===1&&cmd.uid===uid&&cmd.createdAt&&typeof cmd.createdAt.toMillis==='function'&&
    cmd.dayId===baghdadDay(cmd.createdAt.toMillis())&&cmd.dayId===baghdadDay(nowMs)&&
    cmd.createdAt.toMillis()<=nowMs+5000&&nowMs-cmd.createdAt.toMillis()<=12*3600000&&
    commandId===dailyCommandId(cmd.dayId,cmd.action,cmd.target),'task-command-owner-day');
  requireThat(cmd.action==='answer'?Number.isInteger(cmd.choice)&&cmd.choice>=0&&cmd.choice<=3:cmd.choice===null,'task-command-choice');
  requireThat(cmd.action==='quiz_open'?Array.isArray(cmd.selection)&&cmd.selection.length===5:cmd.selection===null,'task-command-selection');
  requireThat(scope==='lab-uid'||allowedOrdinaryTaskActions.has(cmd.action),
    'ordinary-task-evidence-held');
  const existing=await store.runTransaction(async tx=>{
    if(scope==='ordinary-google-demo')await taskAccount(tx,base,uid,scope);
    return tx.get(ackPath);
  });
  if(existing){requireThat(existing.uid===uid&&existing.commandId===commandId&&existing.dayId===cmd.dayId,'task-command-ack-conflict');return existing;}
  let result;
  if(cmd.action==='complete')result=await completeDailyTaskCandidate({store,uid,taskId:cmd.target,nowMs});
  else if(cmd.action==='claim'||cmd.action==='login'){
    requireThat(cmd.action!=='login'||cmd.target==='login','task-command-login');
    result=await claimDailyTaskCandidate({store,uid,taskId:cmd.action==='login'?null:cmd.target,nowMs,permit});
  }else if(cmd.action==='quiz_open'){
    requireThat(cmd.target==='quiz','task-command-quiz');
    result=await openDailyQuizCandidate({store,uid,ids:cmd.selection,nowMs,catalog,permit});
  }else result=await extraDailyRewardCandidate({store,uid,action:cmd.action,target:cmd.target,choice:cmd.choice,nowMs,catalog,commandId,permit});
  const awarded=cmd.action==='claim'||cmd.action==='login'||result.awarded===true;
  const ack={format:1,uid,dayId:cmd.dayId,commandId,action:cmd.action,target:cmd.target,
    accepted:true,completedNow:cmd.action==='complete'&&!result.replayed,awarded,
    pointsDelta:awarded?(cmd.action==='login'?10:cmd.action==='ad_diamonds'?0:5):0,
    progressVersion:result.state.version,questionIds:result.quiz?.questionIds??[],
    viewsToday:result.daily?.diamondViews??0};
  // An interrupted acknowledgement can be retried: receipts above remain the
  // sole award key. Never rerun a local/financial callback after an SDK failure.
  return store.runTransaction(async tx=>{
    if(scope==='ordinary-google-demo')await taskAccount(tx,base,uid,scope);
    const old=await tx.get(ackPath);
    if(old){requireThat(old.uid===uid&&old.commandId===commandId,'task-command-ack-conflict');return old;}
    tx.set(ackPath,ack);return ack;
  });
}

// Internal emulator runner only. No callable, scheduler, or public endpoint.
async function executeOrdinaryGoogleTaskCommand({store,auth,commandId,nowMs,catalog}){
  requireThat(process.env.GCLOUD_PROJECT==='demo-deda-same-home','ordinary-task-demo-only');
  const uid=verifiedOrdinaryCommandUid(store,auth);
  return executeDailyTaskCommandCandidate({store,uid,commandId,nowMs,catalog,
    permit:ordinaryTaskPermit});
}

module.exports={executeOrdinaryGoogleTaskCommand,generateOrdinarySparkStoreRules,readOrdinaryGoogleWalletBalance,purchaseOrdinaryGoogleFrame,claimOrdinaryGoogleDiamondGift,publishLabDailyTasks,dailyCommandId,completeDailyTaskCandidate,openDailyQuizCandidate,executeDailyTaskCommandCandidate,claimDailyTaskCandidate,generateStoreDirectCandidateRules,prepareStoreFrameCandidate,purchaseStoreFrameCandidate,syncStoreFrameReceipts,project,parse,projectAccount,parseAccount,readWalletEvidence,refreshWallet,activateOwnedId,pointTier,pointReceipt,generateWalletRead,mutateFriendCandidate,executeFriendCandidateCommand,generateFriendCandidateRules,buildLeagueCandidate,syncLeagueGiftCandidate,settleLeagueCandidate,generateLeagueCandidateRules,generateGiftsReadCandidateRules,syncHadayaReceiptCandidate};
