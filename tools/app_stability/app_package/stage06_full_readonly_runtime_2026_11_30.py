"""Reuse the existing Android Auth runner on the assembled full package."""
import stage02_lab_android_runtime_2026_11_25 as runtime

def start():
    component = runtime.adb('shell','cmd','package','resolve-activity','--brief',
                            runtime.PACKAGE).decode().strip().splitlines()[-1]
    if not component.startswith(runtime.PACKAGE+'/'):
        raise RuntimeError('unexpected full package launcher')
    runtime.adb('shell','am','start','-n',component)
    runtime.wait_node('ALL_SECTIONS_HELD')

if __name__ == '__main__':
    runtime.start = start
    # Run the previously failing home proof first, before the repeated Auth suite.
    # Independent final exercise of the original home entry using the
    # exact same already verified synthetic identity. No new user.
    import os
    password=os.environ.pop('LAB_HOME_PASSWORD','')
    if len(password)<16: raise RuntimeError('dedicated lab secret required')
    runtime.adb('install','-r',os.environ['STAGE02_APK'])
    try:
        runtime.adb('shell','pm','clear',runtime.PACKAGE)
        start()
        runtime.wait_node('SIGNED_OUT_NO_ADMISSION')
        runtime.credential(password)
        runtime.tap('LOGIN_EXISTING')
        runtime.wait_node('UID_MATCHED_SERVER_UNVERIFIED')
        runtime.tap('VERIFY_SERVER')
        runtime.wait_node('UID_SERVER_VERIFIED')
        runtime.tap('OPEN_DEDA')
        runtime.wait_node('DEDA_QA_ORIGINAL_HOME_ADMITTED',timeout=90)
        # Existing home labels, not a diagnostic page.
        try:
            runtime.wait_node('حسابي',timeout=90)
            runtime.wait_node('هداياي',timeout=90)
        except RuntimeError:
            try:
                state=runtime.adb('get-state').decode().strip()
                print('HOME_ADB_STATE', 'device' if state=='device' else 'unavailable',flush=True)
                alive=bool(runtime.adb('shell','pidof',runtime.PACKAGE).strip())
                print('HOME_APP_PROCESS_ALIVE',alive,flush=True)
            except Exception:
                print('HOME_ANDROID_TRANSPORT_UNAVAILABLE',flush=True)
            # Only fixed known screen-state labels; never dump personal UI.
            known=('تعذر تأكيد إعدادات الحساب','إعادة التحميل',
                   'DEDA_QA_SESSION_HELD_REOPEN_APP','DEDA_QA_ORIGINAL_HOME_ADMITTED')
            try:
                nodes=runtime.ui().iter('node')
                found={label for n in nodes for label in known
                       if label in (n.get('text','')+' '+n.get('content-desc',''))}
                print('HOME_FIXED_SCREEN_STATES',','.join(sorted(found)),flush=True)
            except Exception:
                print('HOME_FIXED_SCREEN_STATES_UNAVAILABLE',flush=True)
            raise
        print('PASS_ORIGINAL_HOME_RENDERED_AFTER_VERIFIED_UID')
    finally:
        try:
            runtime.adb('uninstall',runtime.PACKAGE)
        except RuntimeError:
            print('ANDROID_CLEANUP_TRANSPORT_UNAVAILABLE',flush=True)
    runtime.run()
    print('PASS_FULL_PACKAGE_READONLY_ACCOUNT_WALLET_FRIENDS_LEAGUE_RESTART_RECONNECT')
    print('MUTATION_AUTHORITY_AND_ALL_SECTION_OPERATIONS_NOT_PROVEN_NO_DELIVERY')
