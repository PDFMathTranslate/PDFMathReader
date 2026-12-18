import { UserData } from 'pdf-native';
import { createRecents } from './recents';

export const electronRecents = createRecents({
  read: () => UserData.read('recent-documents.json'),
  write: (text) => UserData.write('recent-documents.json', text),
  modified: () => UserData.modified('recent-documents.json'),
});
