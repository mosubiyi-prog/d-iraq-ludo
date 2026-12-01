import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Optional security PIN UI for the existing unified account.
/// No authentication, Firebase password mutation, persistence, or UID creation
/// occurs here. The parent supplies a verified-owner lease and a server-backed
/// command. Google entry must remain independent of this widget and its fields.
/// Do not mount this card with a legacy phone/PIN or anonymous recovery adapter.
class DedaUnifiedOptionalPinCard extends StatefulWidget {
  const DedaUnifiedOptionalPinCard({
    super.key,
    required this.verifiedUid,
    required this.savePin,
    required this.requestAdminReset,
    required this.arabic,
    required this.fieldDecoration,
    required this.buttonStyle,
  });

  /// Returns only the currently verified owner UID, never a cached local ID.
  final String? Function() verifiedUid;
  /// The server command MUST revalidate the owner UID/lease and enforce
  /// rate limits, secure PIN storage, and no Auth password/UID changes.
  final Future<void> Function(String uid, String pin) savePin;
  /// Existing admin request UI/authority must be adapted to the same UID.
  /// Never call the legacy phone-based anonymous-session helper here.
  final Future<void> Function(String uid) requestAdminReset;
  final bool arabic;
  final InputDecoration Function(String hint, IconData icon) fieldDecoration;
  final ButtonStyle buttonStyle;

  @override
  State<DedaUnifiedOptionalPinCard> createState() =>
      _DedaUnifiedOptionalPinCardState();
}

class _DedaUnifiedOptionalPinCardState
    extends State<DedaUnifiedOptionalPinCard> {
  final _pin = TextEditingController();
  final _confirmation = TextEditingController();
  bool _showPin = false;
  bool _showConfirmation = false;
  bool _busy = false;
  String? _status;

  String _t(String ar, String en) => widget.arabic ? ar : en;

  @override
  void dispose() {
    _pin.dispose();
    _confirmation.dispose();
    super.dispose();
  }

  void _clear() {
    _pin.clear();
    _confirmation.clear();
    _showPin = false;
    _showConfirmation = false;
  }

  Future<void> _submit({required bool reset}) async {
    if (_busy) return;
    final uid = widget.verifiedUid();
    if (uid == null || uid.isEmpty) {
      setState(() => _status = _t(
          'سجّل الدخول بواسطة Google أولاً. الرمز اختياري.',
          'Sign in with Google first. The PIN is optional.'));
      return;
    }
    if (!reset && (!RegExp(r'^[0-9]{6}$').hasMatch(_pin.text) ||
        _pin.text != _confirmation.text)) {
      setState(() => _status = _t(
          'أدخل ستة أرقام متطابقة في الحقلين.',
          'Enter six matching digits in both fields.'));
      return;
    }
    setState(() { _busy = true; _status = null; });
    try {
      if (reset) {
        await widget.requestAdminReset(uid);
      } else {
        await widget.savePin(uid, _pin.text);
      }
      if (!mounted) return;
      final sameOwner = widget.verifiedUid() == uid;
      setState(() {
        _clear();
        _status = !sameOwner
            ? _t('تغيّرت الجلسة. أعد التحقق.', 'Session changed. Verify again.')
            : reset
                ? _t('تم إرسال طلب الرمز إلى الإدارة.', 'Reset request sent.')
                : _t('تم حفظ رمز الأمان.', 'Security PIN saved.');
      });
    } catch (_) {
      if (mounted) setState(() {
        _clear();
        _status = _t('تعذر إكمال الطلب بأمان.', 'Could not complete the request securely.');
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _field(TextEditingController controller, String hint,
      bool shown, VoidCallback toggle, String key) {
    return TextField(
      key: ValueKey(key),
      controller: controller,
      enabled: !_busy,
      keyboardType: TextInputType.number,
      textDirection: TextDirection.ltr,
      obscureText: !shown,
      autocorrect: false,
      enableSuggestions: false,
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(6),
      ],
      decoration: widget.fieldDecoration(hint, Icons.lock_outline).copyWith(
        suffixIcon: IconButton(
          tooltip: shown ? _t('إخفاء الرمز', 'Hide PIN') : _t('إظهار الرمز', 'Show PIN'),
          onPressed: _busy ? null : toggle,
          icon: Icon(shown ? Icons.visibility_off : Icons.visibility),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(_t('إنشاء رمز الأمان (اختياري)', 'Create a security PIN (optional)'),
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        _field(_pin, _t('إنشاء رمز من 6 أرقام', 'Create a 6-digit PIN'),
            _showPin, () => setState(() => _showPin = !_showPin), 'unified-pin'),
        const SizedBox(height: 10),
        _field(_confirmation, _t('تأكيد الرمز', 'Confirm PIN'),
            _showConfirmation, () => setState(() => _showConfirmation = !_showConfirmation),
            'unified-pin-confirm'),
        const SizedBox(height: 12),
        SizedBox(width: double.infinity, child: FilledButton(
          style: widget.buttonStyle,
          onPressed: _busy ? null : () => _submit(reset: false),
          child: Text(_t('حفظ رمز الأمان', 'Save security PIN')),
        )),
        TextButton(
          onPressed: _busy ? null : () => setState(() { _clear(); _status = null; }),
          child: Text(_t('تخطي', 'Skip')),
        ),
        TextButton(
          onPressed: _busy ? null : () => _submit(reset: true),
          child: Text(_t('نسيت الرمز؟ طلب رمز من الإدارة', 'Forgot PIN? Request a code from admin')),
        ),
        if (_status != null) Text(_status!, textAlign: TextAlign.center),
      ],
    );
  }
}
