package com.iprotate.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** Rotation history as JSON Lines, like the desktop app's log, trimmed so it never grows unbounded. */
final class HistoryLog {
    private static final int KEEP = 500;
    private static final long TRIM_ABOVE_BYTES = 400_000;

    private final File file;
    private final Object lock = new Object();

    HistoryLog(File file) {
        this.file = file;
    }

    void append(JSONObject entry) {
        synchronized (lock) {
            try (FileWriter w = new FileWriter(file, true)) {
                w.write(entry.toString());
                w.write("\n");
            } catch (IOException ignored) {
                // history is a convenience, never a reason to fail a rotation
            }
            if (file.length() > TRIM_ABOVE_BYTES) trim();
        }
    }

    /** Oldest first, limited to the newest {@code limit} entries. */
    JSONArray list(int limit) {
        synchronized (lock) {
            List<String> lines = readLines();
            int from = Math.max(0, lines.size() - limit);
            JSONArray out = new JSONArray();
            for (int i = from; i < lines.size(); i++) {
                try {
                    out.put(new JSONObject(lines.get(i)));
                } catch (JSONException ignored) {
                    // skip a damaged line
                }
            }
            return out;
        }
    }

    void clear() {
        synchronized (lock) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    private void trim() {
        List<String> lines = readLines();
        int from = Math.max(0, lines.size() - KEEP);
        try (FileWriter w = new FileWriter(file, false)) {
            for (int i = from; i < lines.size(); i++) {
                w.write(lines.get(i));
                w.write("\n");
            }
        } catch (IOException ignored) {
            // keep the oversized file rather than lose it
        }
    }

    private List<String> readLines() {
        List<String> lines = new ArrayList<>();
        if (!file.exists()) return lines;
        try (BufferedReader r = new BufferedReader(new FileReader(file))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (!line.trim().isEmpty()) lines.add(line);
            }
        } catch (IOException ignored) {
            // return what was read
        }
        return lines;
    }
}
