import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'deda_stage03_lab_uid_storage_2026_11_25.dart';
import 'deda_section_operation_context.dart';

/// UID adapter for the ORIGINAL map collections in the approved lab project.
/// It never logs in, generates an ID, or grants published-place ownership.
class DedaStage04MapBackend {
  static String get uid => DedaStage03LabStorage.uid;
  static FirebaseFirestore get db => FirebaseFirestore.instance;
  static User user() {
    final lease = DedaStage03LabStorage.captureMapIntent();
    final user = FirebaseAuth.instance.currentUser;
    if (!lease() || user == null || user.uid != uid) throw StateError('map-uid-required');
    return user;
  }
  static Future<User> owner(String accountKey) async {
    final value = user();
    if (accountKey != uid) throw StateError('map-owner-key-mismatch');
    return value;
  }
  static Future<String> account(User value) async {
    if (user().uid != value.uid) throw StateError('map-owner-changed');
    return uid;
  }
  static Future<Map<String,dynamic>?> ownPlace() async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    final result = await db.collection('published_places')
      .where('ownerUid',isEqualTo:uid).where('published',isEqualTo:true)
      .limit(2).get(const GetOptions(source:Source.server));
    if (!lease()) throw StateError('map-owner-changed');
    if (result.docs.length > 1) throw StateError('map-owner-ambiguous');
    if (result.docs.isEmpty) return null;
    final doc = result.docs.single, data = doc.data();
    if (data['ownerUid'] != uid || data['accountKey'] != uid || data['published'] != true) {
      throw StateError('map-owner-proof');
    }
    return {...data,'id':doc.id};
  }
  static Future<Map<String,String>> identity() async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    final opening = await DedaStage03LabStorage.readProfile();
    final profile = opening.requireCurrent();
    final idRef = db.collection('deda_share_ids').doc(profile.originalId);
    await db.runTransaction<void>((tx) async {
      final id = await tx.get(idRef);
      opening.requireCurrent();
      if (!lease()) throw StateError('map-owner-changed');
      if (id.exists) {
        if (id.data()?['ownerUid'] != uid || id.data()?['active'] != true ||
            id.data()?['kind'] != 'personal' || id.data()?['publicId'] != profile.originalId) {
          throw StateError('map-original-id-proof-required');
        }
        return;
      }
      // Bind the existing protected original ID; never mint a replacement ID.
      tx.set(idRef,{'publicId':profile.originalId,'ownerUid':uid,'kind':'personal',
        'displayName':profile.displayName,'active':true,
        'createdAt':FieldValue.serverTimestamp(),'updatedAt':FieldValue.serverTimestamp()});
    });
    opening.requireCurrent();
    final place = await ownPlace();
    opening.requireCurrent();
    if (!lease()) throw StateError('map-owner-changed');
    final placeId = (place?['sharePlaceId'] ?? '').toString();
    if (placeId.isNotEmpty) {
      final proof = await db.collection('deda_share_ids').doc(placeId)
        .get(const GetOptions(source:Source.server));
      if (!lease() || !proof.exists || proof.data()?['active'] != true ||
          proof.data()?['ownerUid'] != uid || proof.data()?['kind'] != 'place' ||
          proof.data()?['placeId'] != place?['id']) {
        throw StateError('map-place-id-proof-required');
      }
    }
    return {'personalId':profile.originalId,'placeId':placeId};
  }
  static Future<Map<String,dynamic>?> recoverOwnerRecord() async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    final published = await ownPlace();
    final lock = await db.collection('place_request_locks').doc(uid)
      .get(const GetOptions(source:Source.server));
    if (!lease()) throw StateError('map-owner-changed');
    if (!lock.exists) return published == null ? null : {...published,'mapPendingEditId':null};
    final id = lock.data()?['requestId'];
    if (id is! String || id.isEmpty) throw StateError('map-request-lock');
    final request = await db.collection('place_requests').doc(id)
      .get(const GetOptions(source:Source.server));
    if (!lease() || !request.exists || request.data()?['ownerUid'] != uid ||
        request.data()?['accountKey'] != uid) throw StateError('map-request-owner-proof');
    final row = request.data()!;
    if (published != null) {
      return {...published,'mapPendingEditId':row['requestType'] == 'update' &&
        ['pending','reviewing','needs_changes'].contains(row['status']) ? request.id : null};
    }
    return {...row,'id':row['requestType'] == 'update' && row['status'] == 'approved'
      ? row['originalPlaceId'] : request.id};
  }
  static Future<String> submit(Map<String,dynamic> data,{String? originalPlaceId}) async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    final lock = db.collection('place_request_locks').doc(uid);
    final fresh = db.collection('place_requests').doc();
    final type = originalPlaceId == null ? 'create' : 'update';
    final result = await db.runTransaction<String>((tx) async {
      final locked = await tx.get(lock);
      if (!lease()) throw StateError('map-owner-changed');
      if (locked.exists) {
        final prior = await tx.get(db.collection('place_requests').doc(locked.data()!['requestId'] as String));
        final row = prior.data();
        if (row == null || row['ownerUid'] != uid || row['accountKey'] != uid) throw StateError('map-request-owner-proof');
        if (['pending','reviewing'].contains(row['status'])) {
          if (row['requestType'] == type && row['originalPlaceId'] == originalPlaceId &&
              data.keys.every((key) => row[key] == data[key])) return prior.id;
          throw StateError('active-place-request');
        }
      }
      if (originalPlaceId != null) {
        final place = await tx.get(db.collection('published_places').doc(originalPlaceId));
        if (!place.exists || place.data()?['ownerUid'] != uid || place.data()?['accountKey'] != uid ||
            place.data()?['published'] != true) throw StateError('not-place-owner');
      }
      if (!lease()) throw StateError('map-owner-changed');
      tx.set(fresh,{...data,'ownerUid':uid,'accountKey':uid,'requestType':type,
        if (originalPlaceId != null) 'originalPlaceId':originalPlaceId,
        'status':'pending','createdAt':FieldValue.serverTimestamp(),'updatedAt':FieldValue.serverTimestamp()});
      tx.set(lock,{'requestId':fresh.id,'updatedAt':FieldValue.serverTimestamp()});
      return fresh.id;
    });
    if (!lease()) throw StateError('map-owner-changed');
    return result;
  }
  static Future<String> resubmit(String requestId,Map<String,dynamic> data) async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    final ref = db.collection('place_requests').doc(requestId);
    final lock = db.collection('place_request_locks').doc(uid);
    await db.runTransaction<void>((tx) async {
      final snapshot = await tx.get(ref), locked = await tx.get(lock);
      final row = snapshot.data();
      if (!lease() || row == null || row['ownerUid'] != uid || row['accountKey'] != uid) throw StateError('not-place-owner');
      if (row['status'] == 'pending' && data.keys.every((key) => row[key] == data[key])) return;
      if (row['status'] != 'needs_changes') throw StateError('place-request-not-awaiting-owner-changes');
      if (locked.exists && locked.data()?['requestId'] != requestId) {
        final active = await tx.get(db.collection('place_requests').doc(locked.data()!['requestId'] as String));
        if (active.data() == null || ['pending','reviewing'].contains(active.data()?['status'])) throw StateError('active-place-request');
      }
      if (!lease()) throw StateError('map-owner-changed');
      tx.update(ref,{...data,'status':'pending','updatedAt':FieldValue.serverTimestamp(),'resubmittedAt':FieldValue.serverTimestamp()});
      tx.set(lock,{'requestId':requestId,'updatedAt':FieldValue.serverTimestamp()});
    });
    if (!lease()) throw StateError('map-owner-changed');
    return requestId;
  }
  static Stream<List<Map<String,dynamic>>> shares() async* {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    await for (final snapshot in db.collection('deda_location_shares')
        .where('recipientUid',isEqualTo:uid).limit(100).snapshots(includeMetadataChanges:true)) {
      DedaSectionOperationContext.checkCurrent();
      if (!lease()) throw StateError('map-share-session-changed');
      if (snapshot.metadata.isFromCache || snapshot.metadata.hasPendingWrites) continue;
      String? iso(Object? value) => value is Timestamp ? value.toDate().toIso8601String() : null;
      final rows = snapshot.docs.map((doc) {
        final row = doc.data();
        if (row['recipientUid'] != uid) throw StateError('map-share-recipient');
        return <String,dynamic>{...row,'id':doc.id,
          for (final key in ['createdAt','updatedAt','expiresAt','acceptedAt','rejectedAt'])
            '${key}Iso':iso(row[key])};
      }).toList();
      rows.sort((a,b) => (b['createdAtIso'] ?? '').toString().compareTo((a['createdAtIso'] ?? '').toString()));
      yield rows;
    }
  }
  static Future<void> decide(String id,bool accept) async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    final ref = db.collection('deda_location_shares').doc(id);
    await db.runTransaction<void>((tx) async {
      if (!lease()) throw StateError('map-share-session-changed');
      final snapshot = await tx.get(ref), row = snapshot.data();
      if (!lease() || row == null || row['recipientUid'] != uid) throw StateError('map-share-recipient');
      final desired = accept ? 'accepted' : 'rejected';
      if (row['status'] == desired) return; // Lost acknowledgement is safe to retry.
      if (row['status'] != 'pending' || row['expiresAt'] is! Timestamp ||
          !(row['expiresAt'] as Timestamp).toDate().isAfter(DateTime.now())) {
        throw StateError('map-share-no-longer-pending');
      }
      tx.update(ref,{'status':desired,'updatedAt':FieldValue.serverTimestamp(),
        'readAt':FieldValue.serverTimestamp(),
        (accept ? 'acceptedAt' : 'rejectedAt'):FieldValue.serverTimestamp()});
    });
    if (!lease()) throw StateError('map-share-session-changed');
  }
  static Future<void> vote(String id,String type,bool present,int lifetimeHours) async {
    final lease = DedaStage03LabStorage.captureMapIntent();
    user();
    final ref = db.collection('road_hazards').doc(id);
    final proof = ref.collection('votes').doc(uid);
    await db.runTransaction<void>((tx) async {
      final hazard = await tx.get(ref), previous = await tx.get(proof);
      if (!lease() || !hazard.exists || hazard.data()?['type'] != type ||
          hazard.data()?['status'] != 'active') throw StateError('map-hazard-unavailable');
      final data = hazard.data()!;
      final bool? old = previous.exists ? (previous.data()?['present'] as bool?)
        : (data['reporterUid'] == uid ? true : null);
      if (old == present) return;
      final confirmations = (data['confirmations'] as num).toInt() +
        (present ? 1 : 0) - (old == true ? 1 : 0);
      final resolved = (data['resolvedReports'] as num).toInt() +
        (present ? 0 : 1) - (old == false ? 1 : 0);
      if (confirmations < 0 || resolved < 0) throw StateError('map-hazard-counters');
      tx.set(proof,{'uid':uid,'present':present,'updatedAt':FieldValue.serverTimestamp()});
      tx.update(ref,{'confirmations':confirmations,'resolvedReports':resolved,
        'updatedAt':FieldValue.serverTimestamp(),
        if (present) 'lastConfirmedAt':FieldValue.serverTimestamp(),
        if (present) 'expiresAt':Timestamp.fromDate(DateTime.now().add(Duration(hours:lifetimeHours)))});
    });
    if (!lease()) throw StateError('map-hazard-session-changed');
  }
}
