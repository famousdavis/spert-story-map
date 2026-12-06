// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The Products dashboard's grid of tiles (v0.55.0). Its geometry is the frame's `.sf-tiles` since
// v0.57.0 (FRAME26, contract §3): `repeat(auto-fill, minmax(340px, 1fr))` with 16 px gaps, so 3
// columns at 1280 and 1440, 4 at 1920. The tile itself is unchanged. Reordering is by dragging a tile's grip onto another tile, and the
// dragged project takes that tile's place, in both directions: a box drawn round a whole tile
// promises "this project will go here" (SPERT Forecaster's
// `src/features/projects/components/ProjectList.tsx:118-148` at 38f1a63).
// The order arithmetic is the page's (`moveOnto`); this component reports which tile was dropped
// on which.

import { useId, useState } from 'react';
import type React from 'react';
import ProjectTile, { type TileProject } from './ProjectTile';
import type { TileColor } from '../../lib/projectPrefs';

export interface GridProject extends TileProject {
  isShared: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** v0.60.4: Leave in Delete's place (a member who is not the owner). */
  canLeave: boolean;
  showShare: boolean;
  /** v0.56.0: this person's colour and archive for it, and why they are off (or null). */
  color: TileColor | undefined;
  archived: boolean;
  prefsDisabledReason: string | null;
  /** v0.62.0 (§7.4): signed out, a copy kept in this browser after a move into an account. */
  keptCopy?: boolean;
}

interface ProjectGridProps {
  projects: GridProject[];
  onOpen: (id: string, e: React.MouseEvent<HTMLButtonElement>) => void;
  onShare: (id: string) => void;
  onExport: (id: string) => void;
  onEdit: (id: string) => void;
  onClone: (id: string) => void;
  onDelete: (id: string) => void;
  onLeave: (id: string) => void;
  /** The product whose Leave is in flight, or null. */
  leavingId: string | null;
  /** The project `draggedId` was dropped on the tile of `targetId` (never the same id). */
  onMove: (draggedId: string, targetId: string) => void;
  /** The product whose Tile color popover is open, or null. */
  colorOpenFor: string | null;
  onColorOpenChange: (id: string, open: boolean) => void;
  onPickColor: (id: string, color: TileColor | null) => boolean;
  onArchive: (id: string) => void;
  onUnarchive: (id: string) => void;
  /** Why the grips cannot reorder (R88), or null. */
  dragDisabledReason: string | null;
}

export default function ProjectGrid({
  projects, onOpen, onShare, onExport, onEdit, onClone, onDelete, onLeave, leavingId, onMove,
  colorOpenFor, onColorOpenChange, onPickColor, onArchive, onUnarchive, dragDisabledReason,
}: ProjectGridProps) {
  // Ids for each tile's descriptions, by tile index: a project id may hold a space, and
  // aria-describedby is a space-separated list.
  const idBase = useId();
  // By id, not by index: a refresh can arrive mid-drag (an invitation claimed in the cloud).
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const endDrag = () => {
    setDraggedId(null);
    setOverId(null);
  };

  const handleGripDragStart = (e: React.DragEvent, id: string, index: number) => {
    e.dataTransfer.effectAllowed = 'move';
    // Firefox starts no drag without data. The index, not the id: a drop on another page's text
    // field would otherwise type the project's id there.
    e.dataTransfer.setData('text/plain', String(index));
    // The whole tile as the drag image, found through `data-tile`, not just the small grip.
    let el: HTMLElement | null = e.currentTarget as HTMLElement;
    while (el && !el.dataset.tile) el = el.parentElement;
    if (el) e.dataTransfer.setDragImage(el, 12, el.getBoundingClientRect().height / 2);
    setDraggedId(id);
  };

  const handleDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const dragged = draggedId;
    endDrag();
    if (dragged !== null && dragged !== targetId) onMove(dragged, targetId);
  };

  return (
    <ul className="sf-tiles" data-sf="tiles" aria-label="Products">
      {projects.map((p, index) => (
        <ProjectTile
          key={p.id}
          project={p}
          idBase={`${idBase}-${index}`}
          isShared={p.isShared}
          canEdit={p.canEdit}
          canDelete={p.canDelete}
          canLeave={p.canLeave}
          leaving={leavingId === p.id}
          showShare={p.showShare}
          isDragged={draggedId === p.id}
          isDropTarget={overId === p.id}
          color={p.color}
          archived={p.archived}
          keptCopy={p.keptCopy ?? false}
          colorOpen={colorOpenFor === p.id}
          onColorOpenChange={open => onColorOpenChange(p.id, open)}
          onPickColor={color => onPickColor(p.id, color)}
          onArchive={() => onArchive(p.id)}
          onUnarchive={() => onUnarchive(p.id)}
          prefsDisabledReason={p.prefsDisabledReason}
          dragDisabledReason={dragDisabledReason}
          onOpen={e => onOpen(p.id, e)}
          onShare={() => onShare(p.id)}
          onExport={() => onExport(p.id)}
          onEdit={() => onEdit(p.id)}
          onClone={() => onClone(p.id)}
          onDelete={() => onDelete(p.id)}
          onLeave={() => onLeave(p.id)}
          onGripDragStart={e => handleGripDragStart(e, p.id, index)}
          onDragEnd={endDrag}
          onDragOver={e => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setOverId(p.id);
          }}
          onDragLeave={() => setOverId(null)}
          onDrop={e => handleDrop(e, p.id)}
        />
      ))}
    </ul>
  );
}
