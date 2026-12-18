import { UserData } from 'pdf-native';
import { createDocumentSession } from './document-session';

export const electronDocumentSession = createDocumentSession({
  read: () => UserData.read('document-session.json'),
  write: (text) => UserData.write('document-session.json', text),
});
