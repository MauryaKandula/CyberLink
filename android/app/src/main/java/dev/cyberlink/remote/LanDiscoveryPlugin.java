package dev.cyberlink.remote;

import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * UDP LAN discovery client (port 47801) for automatic DHCP IP recovery.
 * Broadcasts `{"t":"cl.discover","v":1}` off the UI thread and returns matching hosts.
 */
@CapacitorPlugin(name = "LanDiscovery")
public class LanDiscoveryPlugin extends Plugin {
    private static final String TAG = "CyberLinkDiscovery";
    private static final int DISCOVERY_PORT = 47801;
    private static final byte[] PROBE_BYTES = "{\"t\":\"cl.discover\",\"v\":1}".getBytes(StandardCharsets.UTF_8);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile DatagramSocket activeSocket = null;

    @Override
    protected void handleOnDestroy() {
        DatagramSocket s = activeSocket;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
            activeSocket = null;
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void discover(PluginCall call) {
        int rawTimeout = call.getInt("timeoutMs", 500);
        final int timeoutMs = Math.max(150, Math.min(3000, rawTimeout));
        final String targetHostId = call.getString("targetHostId", null);

        executor.execute(() -> {
            Map<String, JSObject> found = new HashMap<>();
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket();
                activeSocket = socket;
                socket.setBroadcast(true);
                socket.setSoTimeout(150);

                Set<InetAddress> targets = new HashSet<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                try {
                    Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
                    while (ifaces != null && ifaces.hasMoreElements()) {
                        NetworkInterface iface = ifaces.nextElement();
                        if (!iface.isUp() || iface.isLoopback()) continue;
                        for (InterfaceAddress ia : iface.getInterfaceAddresses()) {
                            InetAddress bcast = ia.getBroadcast();
                            if (bcast instanceof Inet4Address) {
                                targets.add(bcast);
                            }
                        }
                    }
                } catch (Exception e) {
                    Log.d(TAG, "Interface broadcast enumeration failed: " + e.getMessage());
                }

                for (InetAddress target : targets) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(PROBE_BYTES, PROBE_BYTES.length, target, DISCOVERY_PORT);
                        socket.send(pkt);
                    } catch (Exception ignored) {
                        // Continue trying other broadcast targets
                    }
                }

                long deadline = System.currentTimeMillis() + timeoutMs;
                byte[] buf = new byte[1024];
                while (System.currentTimeMillis() < deadline) {
                    try {
                        DatagramPacket recv = new DatagramPacket(buf, buf.length);
                        socket.receive(recv);
                        String json = new String(recv.getData(), recv.getOffset(), recv.getLength(), StandardCharsets.UTF_8);
                        JSONObject obj = new JSONObject(json);
                        if (!"cl.announce".equals(obj.optString("t"))) continue;
                        String hostId = obj.optString("hostId", "");
                        if (hostId.isEmpty()) continue;
                        String ip = recv.getAddress().getHostAddress();
                        int port = obj.optInt("port", 47800);
                        if (port < 1 || port > 65535) continue;
                        String hostName = obj.optString("hostName", "CyberLink Host");
                        String hostVersion = obj.optString("hostVersion", "");

                        JSObject entry = new JSObject();
                        entry.put("hostId", hostId);
                        entry.put("hostName", hostName);
                        entry.put("ip", ip);
                        entry.put("port", port);
                        entry.put("hostVersion", hostVersion);
                        entry.put("url", "ws://" + ip + ":" + port + "/signal");
                        found.put(hostId, entry);

                        if (targetHostId != null && targetHostId.equals(hostId)) {
                            break;
                        }
                    } catch (SocketTimeoutException ignored) {
                        // Check deadline and loop
                    } catch (Exception ignored) {
                        // Ignore malformed UDP packets
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "LAN discovery error: " + e.getMessage());
            } finally {
                activeSocket = null;
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) {}
                }
            }

            JSArray list = new JSArray();
            for (JSObject item : found.values()) {
                list.put(item);
            }
            JSObject ret = new JSObject();
            ret.put("hosts", list);
            call.resolve(ret);
        });
    }
}
