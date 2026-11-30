"""Reuse the existing Android Auth runner on the assembled full package."""
import stage02_lab_android_runtime_2026_11_25 as runtime
import subprocess
import time
import xml.etree.ElementTree as ET
import threading
import re

TRACE=re.compile(r'\bDEDA_HOME_TRACE_(?:SETTINGS_BEGIN|SETTINGS_LOADED|SETTINGS_READY|SETTINGS_HELD|ORIGINAL_BUILD|ORIGINAL_FRAME)\b')


def trace_reader(proc):
    seen=set()
    for line in proc.stdout:
        match=TRACE.search(line)
        if match and match.group() not in seen:
            seen.add(match.group())
            print(match.group(),flush=True)
    print('HOME_TRACE_STREAM_ENDED',flush=True)



def wait_live_node(label, timeout=65):
    deadline=time.monotonic()+timeout
    lost=0
    while time.monotonic()<deadline:
        try:
            if runtime.adb('get-state').strip()!=b'device':
                raise RuntimeError('transport unavailable')
            lost=0
        except (RuntimeError, subprocess.TimeoutExpired):
            lost+=1
            if lost>=3:
                raise RuntimeError('ANDROID_TRANSPORT_LOST_WHILE_WAITING_FOR_'+label)
            time.sleep(2)
            continue
        try:
            for node in runtime.ui().iter('node'):
                if label in (node.get('text','')+' '+node.get('content-desc','')):
                    return node
        except (RuntimeError, ET.ParseError, subprocess.TimeoutExpired):
            pass
        time.sleep(2)
    raise RuntimeError('expected UI state absent: '+label)


def start():
    component = runtime.adb('shell','cmd','package','resolve-activity','--brief',
                            runtime.PACKAGE).decode().strip().splitlines()[-1]
    if not component.startswith(runtime.PACKAGE+'/'):
        raise RuntimeError('unexpected full package launcher')
    runtime.adb('shell','am','start','-n',component)
    runtime.wait_node('ALL_SECTIONS_HELD')

if __name__ == '__main__':
    runtime.start = start
    runtime.wait_node = wait_live_node
    # Run the previously failing home proof first, before the repeated Auth suite.
    # Independent final exercise of the original home entry using the
    # exact same already verified synthetic identity. No new user.
    import os
    password=os.environ.pop('LAB_HOME_PASSWORD','')
    if len(password)<16: raise RuntimeError('dedicated lab secret required')
    runtime.adb('install','-r',os.environ['STAGE02_APK'])
    # Stream only allowlisted milestones; never emit raw logcat or UI dumps.
    trace=subprocess.Popen(['adb','logcat','-T','1','-v','brief','-s','flutter:I'],
                           stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                           text=True,bufsize=1)
    threading.Thread(target=trace_reader,args=(trace,),daemon=True).start()
    try:
        runtime.adb('shell','pm','clear',runtime.PACKAGE)
        start()
        runtime.wait_node('SIGNED_OUT_NO_ADMISSION')
        runtime.credential(password)
        runtime.tap('LOGIN_EXISTING')
        runtime.wait_node('UID_MATCHED_SERVER_UNVERIFIED')
        runtime.tap('VERIFY_SERVER')
        runtime.wait_node('UID_SERVER_VERIFIED')
        print('PASS_ANDROID_HOME_READ_PRECONDITIONS',flush=True)
        runtime.tap('OPEN_DEDA')
        runtime.wait_node('DEDA_QA_ORIGINAL_HOME_ADMITTED',timeout=90)
        print('PASS_ANDROID_HOME_WRAPPER_ADMITTED',flush=True)
        # Existing home labels, not a diagnostic page.
        try:
            runtime.wait_node('حسابي',timeout=90)
            print('PASS_ANDROID_ORIGINAL_ACCOUNT_CARD_VISIBLE',flush=True)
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
        trace.terminate()
        try:
            trace.wait(timeout=5)
        except subprocess.TimeoutExpired:
            trace.kill()
        try:
            runtime.adb('uninstall',runtime.PACKAGE)
        except (RuntimeError, subprocess.TimeoutExpired):
            print('ANDROID_CLEANUP_TRANSPORT_UNAVAILABLE',flush=True)
    runtime.run()
    print('PASS_FULL_PACKAGE_READONLY_ACCOUNT_WALLET_FRIENDS_LEAGUE_RESTART_RECONNECT')
    print('MUTATION_AUTHORITY_AND_ALL_SECTION_OPERATIONS_NOT_PROVEN_NO_DELIVERY')
