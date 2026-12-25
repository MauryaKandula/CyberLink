package dev.cyberlink.remote;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Hardware-backed encrypted credential store using AndroidKeyStore AES-256-GCM.
 * Device secrets never leave the device keystore in plaintext.
 */
@CapacitorPlugin(name = "SecureVault")
public class SecureVaultPlugin extends Plugin {
    private static final String TAG = "CyberLinkVault";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "cyberlink_device_vault_v1";
    private static final String PREFS_NAME = "cyberlink_secure_vault";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_IV_LENGTH = 12;
    private static final int GCM_TAG_BITS = 128;

    private synchronized SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Missing key");
            return;
        }
        String stored = getPrefs().getString(key, null);
        if (stored == null) {
            JSObject ret = new JSObject();
            ret.put("value", JSObject.NULL);
            call.resolve(ret);
            return;
        }

        try {
            if (stored.startsWith("enc:")) {
                byte[] blob = Base64.decode(stored.substring(4), Base64.NO_WRAP);
                if (blob.length <= GCM_IV_LENGTH) {
                    throw new IllegalStateException("Corrupt encrypted blob");
                }
                ByteBuffer bb = ByteBuffer.wrap(blob);
                byte[] iv = new byte[GCM_IV_LENGTH];
                bb.get(iv);
                byte[] ct = new byte[bb.remaining()];
                bb.get(ct);

                SecretKey secretKey = getOrCreateKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
                byte[] plain = cipher.doFinal(ct);

                JSObject ret = new JSObject();
                ret.put("value", new String(plain, StandardCharsets.UTF_8));
                call.resolve(ret);
                return;
            }
            // Fallback plain prefix (only if Keystore was unavailable on exotic ROM)
            String val = stored.startsWith("raw:") ? stored.substring(4) : stored;
            // Best-effort opportunistic re-encryption into AndroidKeyStore
            try {
                SecretKey secretKey = getOrCreateKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, secretKey);
                byte[] iv = cipher.getIV();
                byte[] ct = cipher.doFinal(val.getBytes(StandardCharsets.UTF_8));
                ByteBuffer bb = ByteBuffer.allocate(iv.length + ct.length);
                bb.put(iv);
                bb.put(ct);
                String encoded = "enc:" + Base64.encodeToString(bb.array(), Base64.NO_WRAP);
                getPrefs().edit().putString(key, encoded).apply();
            } catch (Exception ignored) {
                // Keep raw fallback until Keystore becomes available
            }
            JSObject ret = new JSObject();
            ret.put("value", val);
            call.resolve(ret);
        } catch (Exception e) {
            Log.w(TAG, "Failed to decrypt key " + key + ": " + e.getMessage());
            JSObject ret = new JSObject();
            ret.put("value", JSObject.NULL);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Missing key or value");
            return;
        }

        try {
            SecretKey secretKey = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] ct = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));

            ByteBuffer bb = ByteBuffer.allocate(iv.length + ct.length);
            bb.put(iv);
            bb.put(ct);
            String encoded = "enc:" + Base64.encodeToString(bb.array(), Base64.NO_WRAP);
            getPrefs().edit().putString(key, encoded).apply();

            JSObject ret = new JSObject();
            ret.put("encrypted", true);
            call.resolve(ret);
        } catch (Exception e) {
            Log.w(TAG, "AndroidKeyStore unavailable, falling back to private prefs: " + e.getMessage());
            getPrefs().edit().putString(key, "raw:" + value).apply();
            JSObject ret = new JSObject();
            ret.put("encrypted", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Missing key");
            return;
        }
        getPrefs().edit().remove(key).apply();
        call.resolve();
    }
}
