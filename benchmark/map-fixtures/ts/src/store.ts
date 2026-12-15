export default class Store {
  private items: string[] = [];

  save(item: string) {
    this.items.push(item);
  }

  private compact() {
    this.items = this.items.filter(Boolean);
  }
}
