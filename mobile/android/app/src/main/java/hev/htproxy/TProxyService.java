package hev.htproxy;

/**
 * JNI entry points of hev-socks5-tunnel. The package, class and method names are fixed by the
 * native library (PKGNAME/CLSNAME in its Android build), so this file must not be renamed.
 */
public final class TProxyService {
    static {
        System.loadLibrary("hev-socks5-tunnel");
    }

    private TProxyService() {}

    public static native void TProxyStartService(String configPath, int fd);

    public static native void TProxyStopService();

    public static native long[] TProxyGetStats();
}
