// An add-on whose install gives a promise that rejects.

export async function install() {
  await new Promise(resolve => setTimeout(resolve, 5));
  throw new Error('it said no');
}
