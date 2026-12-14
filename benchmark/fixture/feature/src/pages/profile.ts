import { profileHeader } from "../profile";

export default async function ProfilePage(id: string): Promise<string> {
  return `<h1>${await profileHeader(id, 0, new Date())}</h1>`;
}
