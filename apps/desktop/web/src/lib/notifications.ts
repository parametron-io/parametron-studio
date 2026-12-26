import { invoke } from "@tauri-apps/api/core";

import type { AuthConnectionRequest } from "./ipc";

export interface NotificationIpc {
  id: number;
  projectId: number;
  repoId?: number;
  recipientUserId: number;
  eventType: string;
  actorId?: number;
  targetType: string;
  targetId: string;
  summaryPayload: unknown;
  isRead: boolean;
  readAt?: string;
  createdAt: string;
}

export interface NotificationsListRequest {
  connection: AuthConnectionRequest;
  projectId?: number;
  eventType?: string;
  read?: boolean;
  limit?: number;
  offset?: number;
}

export interface NotificationsListResponse {
  notifications: NotificationIpc[];
  unreadCount: number;
  unreadCountCapped: boolean;
}

export interface NotificationsMarkReadRequest {
  connection: AuthConnectionRequest;
  ids?: number[];
  all?: boolean;
}

export interface NotificationsMarkReadResponse {
  updated: number;
}

export interface NotificationsStreamStartRequest {
  connection: AuthConnectionRequest;
}

export interface NotificationsStreamStartResponse {
  started: boolean;
}

export interface NotificationsStreamStopResponse {
  stopped: boolean;
}

export async function notificationsList(
  request: NotificationsListRequest,
): Promise<NotificationsListResponse> {
  return invoke<NotificationsListResponse>("notifications_list", { request });
}

export async function notificationsMarkRead(
  request: NotificationsMarkReadRequest,
): Promise<NotificationsMarkReadResponse> {
  return invoke<NotificationsMarkReadResponse>("notifications_mark_read", { request });
}

export async function notificationsStreamStart(
  request: NotificationsStreamStartRequest,
): Promise<NotificationsStreamStartResponse> {
  return invoke<NotificationsStreamStartResponse>("notifications_stream_start", { request });
}

export async function notificationsStreamStop(): Promise<NotificationsStreamStopResponse> {
  return invoke<NotificationsStreamStopResponse>("notifications_stream_stop");
}
