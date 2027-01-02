// Some things need a moment. Ask again every second until the answer is yes.
// Gives back that answer, or null when it took too long. One question can take all that time. Then there's still a second one.
export async function until(question, seconds) {
  const giveUp = Date.now() + seconds * 1000;
  for (let tries = 1; tries <= 2 || Date.now() < giveUp; tries++) {
    const answer = await question();
    if (answer) return answer;
    await new Promise((done) => setTimeout(done, 1000));
  }
  return null;
}
