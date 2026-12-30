import type {CloudFile, DiscoveryWork, ScanRoot} from '../../src/types';

export function discoveryDestination(
  roots: ScanRoot[], work: DiscoveryWork | undefined, category: string,
  list: (directory:string, start:number) => Promise<{files:CloudFile[];hasMore:boolean;nextStart:number}>
): Promise<{target:{path:string;fsId:string};createFolder:boolean} | null>;
