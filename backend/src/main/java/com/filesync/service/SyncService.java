package com.filesync.service;

import com.filesync.model.SyncHistory;
import com.filesync.repository.SyncHistoryRepository;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

@Service
public class SyncService {

    public enum SyncState { IDLE, RUNNING, PAUSED }

    private final AtomicReference<SyncState> state = new AtomicReference<>(SyncState.IDLE);
    private final AtomicBoolean pauseRequested = new AtomicBoolean(false);
    private final List<String> syncQueue = Collections.synchronizedList(new ArrayList<>());
    private final List<String> devices = List.of("Device-A (Local)", "Device-B (Cloud)", "Device-C (Mobile)");
    private LocalDateTime lastSyncTime;

    private final SyncHistoryRepository syncRepo;

    public SyncService(SyncHistoryRepository syncRepo) {
        this.syncRepo = syncRepo;
    }

    /**
     * Start the sync process asynchronously.
     */
    @Async
    public void startSync() {
        if (state.get() == SyncState.RUNNING) return;

        state.set(SyncState.RUNNING);
        pauseRequested.set(false);

        // Simulate syncing across devices
        String[] actions = {"SYNC_START", "SYNC_PUSH", "SYNC_PULL", "SYNC_VERIFY", "SYNC_COMPLETE"};
        for (String device : devices) {
            for (String action : actions) {
                if (pauseRequested.get()) {
                    state.set(SyncState.PAUSED);
                    syncRepo.save(new SyncHistory(null, "SYNC_PAUSED", device, "PAUSED"));
                    return;
                }

                syncRepo.save(new SyncHistory(null, action, device, "SYNCED"));
                syncQueue.add("[" + device + "] " + action);

                try {
                    Thread.sleep(300); // Simulate network delay
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        }

        state.set(SyncState.IDLE);
        lastSyncTime = LocalDateTime.now();
        syncRepo.save(new SyncHistory(null, "SYNC_COMPLETE", "All Devices", "SYNCED"));
    }

    /**
     * Pause the sync process.
     */
    public void pauseSync() {
        pauseRequested.set(true);
    }

    /**
     * Resume sync after pause.
     */
    @Async
    public void resumeSync() {
        if (state.get() != SyncState.PAUSED) return;
        pauseRequested.set(false);
        startSync();
    }

    /**
     * Get current sync status.
     */
    public Map<String, Object> getStatus() {
        Map<String, Object> status = new LinkedHashMap<>();
        status.put("state", state.get().name());
        status.put("lastSync", lastSyncTime != null ? lastSyncTime.toString() : "Never");
        status.put("devices", devices);
        status.put("queueSize", syncQueue.size());
        status.put("recentQueue", syncQueue.stream()
                .skip(Math.max(0, syncQueue.size() - 10))
                .toList());
        return status;
    }

    /**
     * Get sync history (last 20).
     */
    public List<SyncHistory> getHistory() {
        return syncRepo.findTop20ByOrderByTimestampDesc();
    }
}
