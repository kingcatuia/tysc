package io.github.kingcatuia.tysc;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * IPv4 addresses that another device on the same network can use to reach this phone. Node.js cannot list them itself on
 * Android 11+, so the app finds them and writes them into run/lan-ips.txt (bridge/src/netinfo.js reads that file).
 */
final class Net {
    private Net() {}

    static List<String> lanIps(Context context) {
        Set<String> out = new LinkedHashSet<>();
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                for (Network n : cm.getAllNetworks()) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                    if (caps == null || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) continue;
                    LinkProperties lp = cm.getLinkProperties(n);
                    if (lp == null) continue;
                    for (LinkAddress la : lp.getLinkAddresses()) add(out, la.getAddress());
                }
            }
        } catch (Throwable ignored) {
            // fall through to the interface list
        }
        try {
            Enumeration<NetworkInterface> all = NetworkInterface.getNetworkInterfaces();
            while (all != null && all.hasMoreElements()) {
                NetworkInterface ni = all.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase(Locale.ROOT);
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") || name.startsWith("dummy")
                        || name.startsWith("v4-") || name.startsWith("clat") || name.startsWith("p2p")) continue;
                Enumeration<InetAddress> addresses = ni.getInetAddresses();
                while (addresses.hasMoreElements()) add(out, addresses.nextElement());
            }
        } catch (Throwable ignored) {
            // some phones refuse to list interfaces
        }
        List<String> list = new ArrayList<>(out);
        Collections.sort(list, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                return rank(a) - rank(b);
            }
        });
        return list;
    }

    private static void add(Set<String> out, InetAddress a) {
        if (a instanceof Inet4Address && !a.isLoopbackAddress() && !a.isLinkLocalAddress() && !a.isAnyLocalAddress()) {
            String host = a.getHostAddress();
            if (host != null) out.add(host);
        }
    }

    /** Same order as bridge/src/netinfo.js: 192.168.x.x, 10.x.x.x, 172.16-31.x.x, the rest. */
    private static int rank(String a) {
        if (a.startsWith("192.168.")) return 0;
        if (a.startsWith("10.")) return 1;
        if (a.matches("^172\\.(1[6-9]|2[0-9]|3[01])\\..*")) return 2;
        return 3;
    }
}
