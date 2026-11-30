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
    runtime.run()
    print('PASS_FULL_PACKAGE_READONLY_ACCOUNT_WALLET_FRIENDS_LEAGUE_RESTART_RECONNECT')
    print('ORIGINAL_HOME_AND_MUTATION_AUTHORITY_STILL_HELD_NO_DELIVERY')
