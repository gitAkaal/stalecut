import { getUser } from "./api/users";
import { formatLongDate } from "./dates";
import en from "./i18n/en.json";

export async function profileHeader(id: string): Promise<string> {
  const user = await getUser(id);
  return `${en.account_title}: ${user.name}, since ${formatLongDate(user.joined)}`;
}
