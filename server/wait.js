// Some things need a moment. Ask again every second until the answer is yes.
// Gives back that answer, or null when it took too long.
export async function until(question, seconds) {
  const giveUp = Date.now() + seconds * 1000;
  while (Date.now() < giveUp) {
    const answer = await question();
    if (answer) return answer;
    await new Promise((done) => setTimeout(done, 1000));
  }
  return null;
}
