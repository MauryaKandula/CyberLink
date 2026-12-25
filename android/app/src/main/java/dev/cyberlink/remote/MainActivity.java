package dev.cyberlink.remote;

import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureVaultPlugin.class);
        registerPlugin(LanDiscoveryPlugin.class);
        super.onCreate(savedInstanceState);

        unlockHighRefreshRate();
        configureLowLatencyWebView();
    }

    @Override
    public void onResume() {
        super.onResume();
        unlockHighRefreshRate();
    }

    /**
     * Unlocks peak display refresh rate (e.g. 120Hz on Galaxy S24 Ultra) matching
     * the current physical panel resolution so WebRTC decoding isn't capped at 60Hz.
     */
    private void unlockHighRefreshRate() {
        Window window = getWindow();
        if (window == null) return;

        WindowManager.LayoutParams lp = window.getAttributes();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Display display = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                display = getDisplay();
            } else {
                display = getWindowManager().getDefaultDisplay();
            }
            if (display != null) {
                Display.Mode current = display.getMode();
                Display.Mode best = current;
                for (Display.Mode mode : display.getSupportedModes()) {
                    boolean sameRes = mode.getPhysicalWidth() == current.getPhysicalWidth()
                            && mode.getPhysicalHeight() == current.getPhysicalHeight();
                    if (sameRes && mode.getRefreshRate() > best.getRefreshRate()) {
                        best = mode;
                    }
                }
                if (best != null && best.getModeId() != lp.preferredDisplayModeId) {
                    lp.preferredDisplayModeId = best.getModeId();
                }
            }
        }
        window.setAttributes(lp);
    }

    private void configureLowLatencyWebView() {
        if (this.bridge == null) return;
        WebView webView = this.bridge.getWebView();
        if (webView == null) return;

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
    }
}
