package com.dorothy.chat;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Backup / restore of all local memory. Files live in the app's private
 * Directory.Data (Context.getFilesDir()).
 *
 * Export writes a dated folder into the public Download directory. On Android
 * 10+ this uses MediaStore (no storage permission needed); older versions fall
 * back to legacy file IO behind WRITE_EXTERNAL_STORAGE.
 *
 * Import uses the system folder picker (SAF) so the user can browse to the
 * backup folder, then copies its contents back over the private data dir.
 * API keys (api_config.json) are deliberately left untouched.
 */
@CapacitorPlugin(
    name = "MemoryBackup",
    permissions = {
        @Permission(
            alias = "storage",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        )
    }
)
public class MemoryBackupPlugin extends Plugin {

    private static final String API_CONFIG = "api_config.json";
    private static final String START_OVER = "start_over.json";
    private static final long MAX_IMPORT_BYTES = 250L * 1024 * 1024;
    private static final int MAX_IMPORT_FILES = 8000;

    @PluginMethod
    public void exportMemory(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermissionCallback");
            return;
        }
        doExport(call);
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) {
            doExport(call);
        } else {
            call.reject("需要存储权限才能导出到下载目录");
        }
    }

    private void doExport(PluginCall call) {
        try {
            File base = getContext().getFilesDir();
            String stamp = new SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US).format(new Date());
            String folder = "记忆备份" + stamp;
            int count = exportDir(base, base, folder);
            if (count == 0) {
                call.reject("没有可导出的记忆文件");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("folder", folder);
            ret.put("count", count);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("导出失败：" + safeMessage(e), e);
        }
    }

    private int exportDir(File base, File dir, String folder) throws Exception {
        File[] files = dir.listFiles();
        if (files == null) return 0;
        int count = 0;
        for (File file : files) {
            if (file.isDirectory()) {
                count += exportDir(base, file, folder);
                continue;
            }
            String name = file.getName();
            if (name.endsWith(".tmp") || name.endsWith(".bak")) continue;
            String rel = relativePath(base, file);
            if (rel.equals(API_CONFIG) || rel.equals(START_OVER)) continue;
            int slash = rel.lastIndexOf('/');
            String subDir = slash < 0 ? "" : rel.substring(0, slash);
            String fileName = slash < 0 ? rel : rel.substring(slash + 1);
            writeShared(folder, subDir, fileName, mimeOf(fileName), readFileBytes(file));
            count++;
        }
        return count;
    }

    private void writeShared(String folder, String subDir, String name, String mime, byte[] data) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            String relative = Environment.DIRECTORY_DOWNLOADS + "/" + folder + "/"
                + (subDir.isEmpty() ? "" : subDir + "/");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relative);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new Exception("无法创建文件 " + name);
            }
            try (OutputStream os = resolver.openOutputStream(uri)) {
                if (os == null) {
                    throw new Exception("无法写入文件 " + name);
                }
                os.write(data);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
        } else {
            File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File destDir = new File(downloads, folder + (subDir.isEmpty() ? "" : "/" + subDir));
            if (!destDir.exists() && !destDir.mkdirs()) {
                throw new Exception("无法创建目录 " + destDir.getName());
            }
            try (FileOutputStream fos = new FileOutputStream(new File(destDir, name))) {
                fos.write(data);
            }
        }
    }

    @PluginMethod
    public void importMemory(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "importFolderResult");
    }

    @ActivityCallback
    private void importFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("已取消导入");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("没有选择文件夹");
            return;
        }
        try {
            int flags = result.getData().getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
            try {
                getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
            } catch (Exception ignored) {
                // Non-persistable is fine; we read immediately.
            }

            Map<String, byte[]> collected = new LinkedHashMap<>();
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            long[] budget = new long[] { MAX_IMPORT_BYTES, MAX_IMPORT_FILES };
            readTree(treeUri, rootId, "", collected, budget);

            if (collected.isEmpty()) {
                call.reject("这个文件夹里没有可导入的记忆，请选择“记忆备份”文件夹本身");
                return;
            }
            boolean valid = collected.containsKey("persona.txt")
                || collected.containsKey("config.json")
                || hasMemoryFile(collected);
            if (!valid) {
                call.reject("没有检测到记忆备份内容，请选择“记忆备份”文件夹本身");
                return;
            }

            File base = getContext().getFilesDir();
            clearMemoryData(base);
            int written = 0;
            for (Map.Entry<String, byte[]> entry : collected.entrySet()) {
                String rel = entry.getKey();
                if (!isSafeRelative(rel)) continue;
                File dest = new File(base, rel);
                File parent = dest.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) continue;
                try (FileOutputStream fos = new FileOutputStream(dest)) {
                    fos.write(entry.getValue());
                }
                written++;
            }

            JSObject ret = new JSObject();
            ret.put("count", written);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("导入失败：" + safeMessage(e), e);
        }
    }

    private void readTree(Uri treeUri, String parentDocId, String pathPrefix,
                          Map<String, byte[]> out, long[] budget) throws Exception {
        if (budget[1] <= 0 || budget[0] <= 0) return;
        ContentResolver resolver = getContext().getContentResolver();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        Cursor cursor = resolver.query(
            childrenUri,
            new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
            },
            null, null, null
        );
        if (cursor == null) return;
        try {
            while (cursor.moveToNext() && budget[1] > 0 && budget[0] > 0) {
                String docId = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                if (name == null) continue;
                String childPath = pathPrefix.isEmpty() ? name : pathPrefix + "/" + name;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    readTree(treeUri, docId, childPath, out, budget);
                    continue;
                }
                if (!isWantedFile(childPath)) continue;
                Uri fileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                byte[] bytes;
                try (InputStream is = resolver.openInputStream(fileUri)) {
                    if (is == null) continue;
                    bytes = readStreamBytes(is, budget[0]);
                }
                budget[0] -= bytes.length;
                budget[1] -= 1;
                out.put(childPath, bytes);
            }
        } finally {
            cursor.close();
        }
    }

    private boolean isWantedFile(String rel) {
        String name = rel.substring(rel.lastIndexOf('/') + 1);
        if (name.endsWith(".tmp") || name.endsWith(".bak")) return false;
        if (name.equals(API_CONFIG) || name.equals(START_OVER)) return false;
        if (rel.equals("persona.txt") || rel.equals("config.json")) return true;
        if (rel.startsWith("memory/")) {
            String lower = name.toLowerCase(Locale.US);
            return lower.endsWith(".json")
                || lower.endsWith(".jpeg") || lower.endsWith(".jpg")
                || lower.endsWith(".png") || lower.endsWith(".webp")
                || lower.endsWith(".gif");
        }
        return false;
    }

    private boolean hasMemoryFile(Map<String, byte[]> data) {
        for (String key : data.keySet()) {
            if (key.startsWith("memory/")) return true;
        }
        return false;
    }

    private void clearMemoryData(File base) throws Exception {
        deleteRecursively(new File(base, "memory"));
        File persona = new File(base, "persona.txt");
        if (persona.exists()) {
            //noinspection ResultOfMethodCallIgnored
            persona.delete();
        }
        File config = new File(base, "config.json");
        if (config.exists()) {
            //noinspection ResultOfMethodCallIgnored
            config.delete();
        }
    }

    private void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    private boolean isSafeRelative(String rel) {
        if (rel == null || rel.isEmpty()) return false;
        if (rel.startsWith("/") || rel.contains("..") || rel.contains("\\")) return false;
        return !rel.equals(API_CONFIG) && !rel.equals(START_OVER);
    }

    private String relativePath(File base, File file) {
        String basePath = base.getAbsolutePath();
        String path = file.getAbsolutePath();
        String rel = path.startsWith(basePath) ? path.substring(basePath.length()) : path;
        if (rel.startsWith("/")) rel = rel.substring(1);
        return rel.replace('\\', '/');
    }

    private String mimeOf(String name) {
        String lower = name.toLowerCase(Locale.US);
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".txt")) return "text/plain";
        if (lower.endsWith(".jpeg") || lower.endsWith(".jpg")) return "image/jpeg";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        return "application/octet-stream";
    }

    private byte[] readFileBytes(File file) throws Exception {
        try (FileInputStream fis = new FileInputStream(file)) {
            return readStreamBytes(fis, Long.MAX_VALUE);
        }
    }

    private byte[] readStreamBytes(InputStream is, long limit) throws Exception {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        long total = 0;
        int read;
        while ((read = is.read(chunk)) != -1) {
            total += read;
            if (total > limit) {
                throw new Exception("文件过大");
            }
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }

    private String safeMessage(Exception e) {
        String message = e.getMessage();
        return message == null ? e.getClass().getSimpleName() : message;
    }
}
