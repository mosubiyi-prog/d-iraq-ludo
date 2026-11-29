"""Bind existing support UI, draft and ticket transport to the approved UID."""
import argparse
import shutil
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'tools/app_stability'))
from bind_auth_runtime import body_range
from bind_stage2_home_2026_11_24 import one,span,visual_signature
MODULE='deda_stage04_support_lifetime_2026_11_29.dart'
MARK='DedaStage04SupportLifetime<DedaContactPage>'

def patch_main(source):
    if MARK in source:raise ValueError('SUPPORT_ALREADY_BOUND')
    a,z=span(source,'class _DedaContactPageState ')
    old=source[a:z]
    body=one(old,'with DedaSectionState<DedaContactPage>',
      'with DedaSectionState<DedaContactPage>, '+MARK,'support-same-section')
    if 'if (!dedaSectionCurrent || _saving || _submitting) return;' not in body:
        raise ValueError('SUPPORT_PREVIOUS_CONTACT_FENCE_REQUIRED')
    body=one(body,'DedaPrivateDataBridge.readString(prefs, _draftKey)',
      'supportReadDraft(prefs)','support-central-read')
    if body.count('DedaPrivateDataBridge.write(prefs,')!=2:
        raise ValueError('SUPPORT_ORIGINAL_DRAFT_WRITES_REQUIRED')
    body=body.replace('DedaPrivateDataBridge.write(prefs,','supportWriteDraft(prefs,')
    body=one(body,'      if (!dedaSectionCurrent || raw == null || raw.isEmpty) return;',
      '''      if(supportUidMode && dedaSectionCurrent) {
        _messageController.clear(); _attachedImagePaths.clear(); _savedAt=null;
      }
      if (!dedaSectionCurrent || raw == null || raw.isEmpty) return;''','support-no-stale-empty-draft')
    body=one(body,'  Widget build(BuildContext context) {',
      '''  Widget build(BuildContext context) {
    final supportHold=supportHoldView(_loadDraft);
    if(supportHold!=null) return supportHold;''','support-confirmed-draft-before-controls')
    # History is read directly by UID. Do not enter the old profile/phone sync.
    a1,z1,_,_=body_range(body,'_showMySupportHistory')
    part=one(body[a1:z1],'      try {\n        await ',
      '      if(!DedaStage03LabStorage.supportLabMode) try {\n        await ',
      'support-no-legacy-profile-sync')
    # Locate the exact original SafeArea expression, not the whitespace or
    # closing punctuation of the outer modal/section/await wrappers.
    from bind_stage2_home_2026_11_24 import tokens,pairs
    anchor='builder: (sheetContext) => SafeArea('
    if part.count(anchor)!=1:
        raise ValueError('SUPPORT_HISTORY_BUILDER_ANCHOR')
    opening=part.index(anchor)+len(anchor)-1
    ts=tokens(part+'}'); match=pairs(ts)
    starts=[i for i,(word,start,end) in enumerate(ts)
            if word=='(' and start==opening]
    if len(starts)!=1 or starts[0] not in match:
        raise ValueError('SUPPORT_HISTORY_BUILDER_UNBALANCED')
    closing=ts[match[starts[0]]][2]
    part=part[:closing]+')'+part[closing:]
    part=one(part,anchor,
      'builder: (sheetContext) => supportPrivateView((sheetContext) => SafeArea(',
      'support-history-lifetime')
    pairs(tokens(part+'}'))
    body=body[:a1]+part+body[z1:]
    # Keep the success confirmation if only post-send draft cleanup fails.
    # The ticket has already been acknowledged; never report it as unsent.
    a1,z1,_,_=body_range(body,'_prepareMessage')
    part=body[a1:z1]
    # Await wrappers vary with source assembly; replace the full original
    # cleanup statement using its token-balanced outer call boundary.
    ts=tokens(part+'}'); match=pairs(ts); edits=[]
    for i,(word,start,end) in enumerate(ts):
        if word=='await':
            j=i+1
            while j<len(ts) and ts[j][0]!=';':
                j=match[j]+1 if j in match else j+1
            statement=part[start:ts[j][2]]
            if 'supportWriteDraft(prefs, _draftKey, null)' in statement:
                edits.append((start,ts[j][2],statement))
    if len(edits)!=1:raise ValueError('SUPPORT_POST_SEND_CLEANUP_ANCHOR')
    start,end,statement=edits[0]
    part=part[:start]+'''try { '''+statement+''' } catch (_) {
        if(!supportUidMode) rethrow;
        // The existing sent dialog still reports the acknowledged reference.
      }'''+part[end:]
    body=body[:a1]+part+body[z1:]
    a1,z1,_,_=body_range(body,'_saveDraft')
    part=one(body[a1:z1],'    } finally {',
      '    } catch (_) {\n      if(!supportUidMode) rethrow;\n    } finally {',
      'support-save-failure-visible-in-hold')
    part=one(part,"'تم حفظ رسالة التواصل كمسودة على هذا الهاتف.'",
      "supportUidMode ? 'تم تأكيد حفظ مسودة التواصل في حسابك.' : 'تم حفظ رسالة التواصل كمسودة على هذا الهاتف.'",'support-save-ar')
    part=one(part,"'Contact message draft saved on this phone.'",
      "supportUidMode ? 'Contact draft confirmed in your account.' : 'Contact message draft saved on this phone.'",'support-save-en')
    body=body[:a1]+part+body[z1:]
    if visual_signature(old)!=visual_signature(body):raise ValueError('SUPPORT_VISUAL_CHANGE')
    result=source[:a]+body+source[z:]
    anchor="import 'deda_stage03_lab_uid_storage_2026_11_25.dart';"
    return one(result,anchor,anchor+"\nimport '"+MODULE+"';",'support-existing-storage-import')

def patch_backend(source):
    if 'SUPPORT_STAGE04_EXISTING_TRANSPORT_UID' in source:raise ValueError('SUPPORT_BACKEND_ALREADY_BOUND')
    for method in ('submitSupport','mySupportRequests'):
        a,z,_,_=body_range(source,method)
        body=source[a+1:z]
        if body.count('_ensurePublicUser()')!=1:raise ValueError('SUPPORT_EXISTING_TRANSPORT_USER')
        body=body.replace('_ensurePublicUser()',
          '(DedaStage03LabStorage.supportLabMode ? DedaStage03LabStorage.supportUser() : _ensurePublicUser())')
        if method=='submitSupport':
            body=one(body,'final accountKey = accountKeyForPhone(cleanPhone);',
              'final accountKey = DedaStage03LabStorage.supportLabMode ? user.uid : accountKeyForPhone(cleanPhone);','support-uid-account-key')
            body=one(body,"    try {\n      await ",
              "    if(!DedaStage03LabStorage.supportLabMode) try {\n      await ",'support-no-legacy-users-write')
        else:
            # The new branch is strict: permission/network failures must reach
            # the original error UI rather than displaying false empty history.
            body='''
    // SUPPORT_STAGE04_EXISTING_TRANSPORT_UID
    if(DedaStage03LabStorage.supportLabMode) {
      final current=DedaStage03LabStorage.captureSupportIntent();
      final user=await DedaStage03LabStorage.supportUser();
      final snapshot=await FirebaseFirestore.instance.collection('support_requests')
        .where('ownerUid',isEqualTo:user.uid).limit(50).get();
      if(!current()) throw StateError('support-session-expired');
      final items=snapshot.docs.map((doc)=><String,dynamic>{'id':doc.id,...doc.data()}).toList();
      int millis(dynamic value)=>value is Timestamp ? value.millisecondsSinceEpoch : 0;
      items.sort((a,b)=>millis(b['createdAt']).compareTo(millis(a['createdAt'])));
      return items;
    }
'''+body
        source=source[:a+1]+body+source[z:]
    # Earlier stage04 map wiring already installs this same storage import.
    if "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';" not in source:
        raise ValueError('SUPPORT_REQUIRES_EXISTING_BACKEND_UID_IMPORT')
    return source

def bind(project):
    project=Path(project).resolve()
    if project==ROOT or ROOT in project.parents or project in ROOT.parents:
        raise ValueError('SUPPORT_DISPOSABLE_REQUIRED')
    main=project/'lib/main.dart';backend=project/'lib/deda_backend.dart'
    result=patch_main(main.read_text());back=patch_backend(backend.read_text())
    target=project/'lib'/MODULE
    if target.exists():raise ValueError('SUPPORT_DUPLICATE_MODULE')
    shutil.copyfile(ROOT/'lib'/MODULE,target)
    # Earlier binders copy storage from this exact repository head.
    main.write_text(result);backend.write_text(back)
    print('PASS_STAGE04_SUPPORT_SAME_UID_JOURNAL_ORIGINAL_TICKET_PHOTO_AND_HISTORY')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('project',type=Path);bind(p.parse_args().project)
