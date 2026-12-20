import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it} from 'vitest';
import {createDatabase} from '../db.js';
import {rotateEpoch} from './027_catalog.js';
import {MovieRepository} from '../../repositories/movieRepository.js';
import {FolderRepository} from '../../repositories/folderRepository.js';
import {PlaybackGenerationRepository} from '../../repositories/playbackGenerationRepository.js';
import {PlaybackProgressRepository} from '../../repositories/playbackProgressRepository.js';
import {InstallationRepository} from '../../repositories/installationRepository.js';
import {ProfileRepository} from '../../repositories/profileRepository.js';
import {CatalogRepository} from '../../repositories/catalogRepository.js';

it('keeps pending files and viewer progress on restart and fences saves after restore',()=>{
  const root=mkdtempSync(join(tmpdir(),'ottlib-epoch-'));
  let db=createDatabase(root);
  try {
    const profile=new ProfileRepository(db).getOwner()!.id;
    const folder=new FolderRepository(db).create(root);
    new MovieRepository(db).upsertScanned({folderId:folder.id,path:join(root,'a.mp4'),filename:'a.mp4',
      title:'A',year:null,size:100,mtimeMs:1,seenAt:'2026-01-01T00:00:00.000Z'});
    new PlaybackGenerationRepository(db).start(1,profile,'old');
    new PlaybackProgressRepository(db).set(1,profile,null,15000,30000);
    const before=new InstallationRepository(db).state(profile);
    const [pending]=new CatalogRepository(db).pending();
    db.close();
    db=createDatabase(root);
    expect(new InstallationRepository(db).state(profile).dataEpoch).toBe(before.dataEpoch);
    expect(new CatalogRepository(db).pending()).toEqual([pending]);
    db.close();
    rotateEpoch(join(root,'library.sqlite'));
    db=createDatabase(root);
    const restored=new InstallationRepository(db).state(profile);
    expect(restored.installationId).toBe(before.installationId);
    expect(restored.dataEpoch).not.toBe(before.dataEpoch);
    expect(new PlaybackGenerationRepository(db).get(1,profile)).toBeUndefined();
    expect(new PlaybackProgressRepository(db).get(1,profile)?.positionMs).toBe(15000);
  } finally {
    if (db.open) db.close();
    rmSync(root,{recursive:true,force:true});
  }
});
