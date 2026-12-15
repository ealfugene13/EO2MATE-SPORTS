import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

export type PlayerPhotoInput = { file: File; playerId: string; oldPath?: string | null };
type Item = { name: string; playerId: string; status: 'pending' | 'uploading' | 'saved' | 'failed'; error?: string; path?: string };
export type PlayerPhotoJob = { id: string; organizationId: string; status: 'running' | 'finished'; items: Item[] };

let job: PlayerPhotoJob | null = null;
let generation = 0;
const listeners = new Set<() => void>();
const publish = (next: PlayerPhotoJob | null) => {
  job = next;
  listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const getSnapshot = () => job;

export function usePlayerPhotoUpload() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function dismissPlayerPhotoUpload() {
  if (job?.status !== 'running') publish(null);
}

export function resetPlayerPhotoUploads() {
  generation++;
  publish(null);
}

function message(error: unknown) {
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message : 'Photo upload failed.';
}

// The job lives outside route components and continues during client-side navigation.
export function startPlayerPhotoUpload(organizationId: string, inputs: PlayerPhotoInput[], removeOld = true) {
  if (job?.status === 'running') throw new Error('A player photo upload is already running.');
  if (!inputs.length) throw new Error('Choose at least one photo.');
  const token = ++generation;
  const id = crypto.randomUUID();
  let current: PlayerPhotoJob = {
    id, organizationId, status: 'running',
    items: inputs.map(({ file, playerId }) => ({ name: file.name, playerId, status: 'pending' }))
  };
  const updateItem = (index: number, patch: Partial<Item>) => {
    current = { ...current, items: current.items.map((item, i) => i === index ? { ...item, ...patch } : item) };
    if (token === generation) publish(current);
  };
  publish(current);
  return (async () => {
    for (let index = 0; index < inputs.length && token === generation; index++) {
      const { file, playerId, oldPath } = inputs[index];
      updateItem(index, { status: 'uploading' });
      const safeName = file.name.toLowerCase().replace(/[^a-z0-9._-]/g, '-');
      const path = `${organizationId}/${playerId}/${crypto.randomUUID()}-${safeName}`;
      let uploaded = false;
      try {
        if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
          throw new Error('Choose a JPG, PNG, WebP, or GIF under 5 MB.');
        }
        const { error: uploadError } = await supabase.storage.from('player-photos').upload(path, file, {
          cacheControl: '3600', upsert: false, contentType: file.type
        });
        if (uploadError) throw uploadError;
        uploaded = true;
        if (token !== generation) {
          await supabase.storage.from('player-photos').remove([path]);
          break;
        }
        const { error: updateError } = await supabase.from('players').update({ photo_path: path })
          .eq('id', playerId).eq('organization_id', organizationId);
        if (updateError) throw updateError;
        uploaded = false;
        updateItem(index, { status: 'saved', path });
        if (removeOld && oldPath?.startsWith(`${organizationId}/`) && oldPath !== path) {
          try { await supabase.storage.from('player-photos').remove([oldPath]); } catch { /* Photo is already saved. */ }
        }
      } catch (error) {
        if (uploaded) {
          try { await supabase.storage.from('player-photos').remove([path]); } catch { /* Best effort cleanup. */ }
        }
        updateItem(index, { status: 'failed', error: message(error) });
      }
    }
    current = { ...current, status: 'finished' };
    if (token === generation) publish(current);
    return current;
  })();
}
