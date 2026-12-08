import 'dart:async';

/// Concurrency checks only. Never grants an account, role, balance or ownership.
/// The selected account and the SDK principal remain independent evidence.
class DedaSectionOperationContext {
  DedaSectionOperationContext._(this.owner, this.isCurrent, this.principal, this.parent)
      : _expectedPrincipal = principal();
  static final Object _zoneKey = Object();
  final Object owner;
  final bool Function() isCurrent;
  final Object? Function() principal;
  final DedaSectionOperationContext? parent;
  Object? _expectedPrincipal;

  static DedaSectionOperationContext? get _current {
    final value = Zone.current[_zoneKey];
    return value is DedaSectionOperationContext ? value : null;
  }
  static bool get hasCurrent => _current != null;

  static void checkCurrent() {
    // Child routes never outlive their originating Home/account lease.
    for (var context = _current; context != null; context = context.parent) {
      if (!context.isCurrent() ||
          context._expectedPrincipal != context.principal()) {
        throw const DedaSectionOperationExpired();
      }
    }
  }

  /// Only the shared auth lane calls this after verifying the result of its
  /// own SDK mutation. It cannot adopt an account-selection change.
  static void adoptVerifiedPrincipal() {
    final context = _current;
    if (context == null) return;
    final previous = context._expectedPrincipal;
    final adopted = context.principal();
    final affected = [context];
    var samePrincipalChain = true;
    for (var ancestor = context.parent;
         ancestor != null; ancestor = ancestor.parent) {
      if (!ancestor.isCurrent()) throw const DedaSectionOperationExpired();
      samePrincipalChain = samePrincipalChain &&
          ancestor._expectedPrincipal == previous;
      if (samePrincipalChain && ancestor.principal() == adopted) {
        affected.add(ancestor);
      } else {
        samePrincipalChain = false;
        if (ancestor.principal() != ancestor._expectedPrincipal) {
          throw const DedaSectionOperationExpired();
        }
      }
    }
    if (!context.isCurrent()) throw const DedaSectionOperationExpired();
    for (final scope in affected) {
      scope._expectedPrincipal = adopted;
    }
  }

  static Future<T> run<T>({required Object owner,
    required bool Function() isCurrent,
    required Object? Function() principal,
    required Future<T> Function() action}) async {
    final inherited = _current;
    checkCurrent();
    final context = DedaSectionOperationContext._(owner, isCurrent, principal, inherited);
    return runZoned(() async {
      checkCurrent();
      final result = await action();
      checkCurrent();
      return result;
    }, zoneValues: {_zoneKey: context});
  }

  static Future<void> runVoid({required Object owner,
    required bool Function() isCurrent,
    required Object? Function() principal,
    required Future<void> Function() action}) async {
    final nested = _current != null;
    try {
      await run<void>(owner: owner, isCurrent: isCurrent,
          principal: principal, action: action);
    } on DedaSectionOperationExpired {
      // Only a top-level UI event may silently finish after its page expires.
      // Nested calls must throw so the caller cannot continue a write chain.
      if (nested) rethrow;
    }
  }

  static Future<T> wait<T>(FutureOr<T> Function() action) async {
    checkCurrent();
    try {
      final value = await action();
      checkCurrent();
      return value;
    } catch (_) {
      checkCurrent();
      rethrow;
    }
  }

  static Stream<T> guardStream<T>(Stream<T> source) async* {
    checkCurrent();
    await for (final event in source) {
      checkCurrent();
      yield event;
    }
    checkCurrent();
  }

  /// Observe detached work without changing what an existing await receives.
  /// A cancelled page may never reach its original later await (e.g. AdMob
  /// dismissal after a reward callback). Its old future must still be observed.
  static Future<T> observe<T>(Future<T> future) {
    unawaited(future.then<void>((_) {}, onError: (Object _, StackTrace __) {}));
    return future;
  }
}

class DedaSectionOperationExpired implements Exception {
  const DedaSectionOperationExpired();
}
