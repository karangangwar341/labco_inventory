import { apiClient } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { BackupRecord, BackupStatusSummary, DatabaseRestoreResult, SystemHealth } from './backups.types';

export const backupsService = {
  getBackups: async (params?: { status?: string; limit?: number }): Promise<BackupRecord[]> => {
    return apiClient.get<BackupRecord[]>(endpoints.backups.list(params));
  },

  getBackupStatusSummary: async (): Promise<BackupStatusSummary> => {
    return apiClient.get<BackupStatusSummary>(endpoints.backups.summary());
  },

  triggerBackup: async (backupType = 'MANUAL'): Promise<BackupRecord> => {
    return apiClient.post<BackupRecord>(endpoints.backups.trigger(), { backupType });
  },

  downloadAllReportsZip: async (): Promise<Blob> => {
    return apiClient.get<Blob>(endpoints.backups.download('zip'), { responseType: 'blob' });
  },

  downloadDatabaseJson: async (): Promise<Blob> => {
    return apiClient.get<Blob>(endpoints.backups.download('database'), { responseType: 'blob' });
  },

  downloadBackupById: async (id: string): Promise<Blob> => {
    return apiClient.get<Blob>(endpoints.backups.downloadById(id), { responseType: 'blob' });
  },

  restoreBackup: async (params: {
    file: File;
    confirmPhrase: string;
    temporaryPasswordForNewUsers?: string;
  }): Promise<DatabaseRestoreResult> => {
    const formData = new FormData();
    formData.append('file', params.file);
    formData.append('confirmPhrase', params.confirmPhrase);
    if (params.temporaryPasswordForNewUsers?.trim()) {
      formData.append('temporaryPasswordForNewUsers', params.temporaryPasswordForNewUsers.trim());
    }
    return apiClient.post<DatabaseRestoreResult>(endpoints.backups.restore(), formData);
  },

  getHealth: async (): Promise<SystemHealth> => {
    return apiClient.get<SystemHealth>(endpoints.health.check());
  },
};
