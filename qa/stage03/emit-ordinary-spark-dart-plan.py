"""Run the actual Dart checkout planner in an isolated SDK-only harness.

Firestore SDK wrapper types are represented here as pure values. Auth and
rules are exercised separately by submitting the printed rows as an ordinary
client. This script does not execute any write or Flutter Android code.
"""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[2]
source = (root / 'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text()
start = source.index('class DedaStage04PersonalWallet {')
stop = source.index('/// Exact synthetic campaign event identities', start)
planner = source[start:stop]
adapter = r"""
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:crypto/crypto.dart' show sha256;
class Timestamp {
  final int millisecondsSinceEpoch;
  Timestamp.fromMillisecondsSinceEpoch(this.millisecondsSinceEpoch);
  Map<String,int> toJson()=> {'__timestampMs':millisecondsSinceEpoch};
}
class DedaStage02LabSingleUid { static const approvedUid='PLmG06Uhhheef1hDE2MLfX6DEpg2'; }
class DedaPrivateDataConflict implements Exception {const DedaPrivateDataConflict();}
int dedaProfileVisibleDiamonds({required int ordinaryEarnedAndGifted,
  required bool hasGeneralManagerPersonalWallet,required int generalManagerPersonal}) =>
  hasGeneralManagerPersonalWallet ? generalManagerPersonal : ordinaryEarnedAndGifted;
class _Sources {
  final Map<String,dynamic> progress,inventory,account;
  _Sources(this.progress,this.inventory,this.account);
}
class DedaStage04ProfileView {
  final _Sources _source;
  DedaStage04ProfileView(this._source);
  String get uid=>_source.account['uid'] as String;
  String get originalId=>_source.account['profile']['originalId'] as String;
  int get progressRevision=>_source.progress['version'] as int;
  int get inventoryRevision=>_source.inventory['revision'] as int;
  int get accountRevision=>_source.account['revision'] as int;
  Map<String,dynamic> get _balances=>Map<String,dynamic>.from(_source.progress['balances'] as Map);
  int get earnedDiamonds=>_balances['earnedDiamonds'] as int;
  List get frameRecords=>_source.inventory['frames'] as List;
  Set<String> get verifiedPaidFrameIds=>frameRecords.map((r)=>r['frameId'] as String).toSet();
}
void main() {
  final v=jsonDecode(stdin.readLineSync()!) as Map<String,dynamic>;
  Map<String,dynamic> m(String k)=>Map<String,dynamic>.from(v[k] as Map);
  final profile=DedaStage04ProfileView(_Sources(m('progress'),m('inventory'),m('account')));
  final result=DedaStage04StoreDirectRows.prepare(profile:profile,
    frameId:v['frameId'] as String,walletRow:m('wallet'),gift:m('gift'),personal:null,
    native:m('native'),createdMs:v['createdMs'] as int,ordinarySpark:true);
  stdout.write(jsonEncode(result));
}
"""
sdk = os.environ['DEDA_SPARK_DART_QA']
config = Path(os.environ['DEDA_SPARK_DART_PACKAGE_CONFIG']).resolve(strict=True)
with tempfile.TemporaryDirectory(prefix='deda-real-dart-plan-') as directory:
    dart = Path(directory) / 'actual.dart'
    dart.write_text(adapter + planner)
    result = subprocess.run([sdk, '--packages=' + str(config), str(dart)], input=sys.stdin.buffer.read(), capture_output=True)
    sys.stdout.buffer.write(result.stdout)
    sys.stderr.buffer.write(result.stderr)
    sys.exit(result.returncode)
