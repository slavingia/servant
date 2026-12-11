// The public /why page: where Servant came from and why we're hopeful about the work it changes.
import { publicPage } from "./public-page.mjs";

export const whyPage = ({ footer, theme } = {}) => publicPage("Why Servant", `
<h1>Why Servant</h1>
<p class="lede">The people who notice a problem in public service should be able to get it fixed the same day.</p>

<h2>How it started</h2>
<p>Servant began as one person's workaround. A public servant building a government app wanted to reach the coding agent on his work laptop from his phone. The first version passed messages through a consumer chat app. No personal data went through it, but a government team doing its work over a consumer messaging app looked wrong to the people responsible for security, and they were right to say so.</p>
<p>So he built a plain chat app that talked only to his own laptop. It was meant for him alone.</p>
<p>Then colleagues asked to use it: a content writer, a designer, an engineer. Each of them could now ask the agent directly to change a sentence, adjust a design or fix a bug, without installing developer tools or getting access to the code. The agent does the work on the team's own computer, and every change still goes to a person for review.</p>
<p>That is Servant today: an agent the whole team can ask, alongside channels, direct messages, files and voice memos, on a server the team runs.</p>

<h2>What it looks like</h2>
<ul>
<li><strong>A Friday evening bug.</strong> A colleague reported it by text. It was forwarded to the agent from the phone's share menu. The agent opened a change for review, tested it on iPhone and Android, asked for a sign-in code by notification, and sent new builds to both app stores. It took about 40 minutes of agent time, and nobody sat at a desk.</li>
<li><strong>Fixing what you see.</strong> A teammate right-clicks something on a web page and writes what's wrong: the spacing is off, and a tab should have a shorter name. The agent reads the page, makes the fix in both places it appears, updates the translated text too, and opens it for review.</li>
<li><strong>Minutes, not months.</strong> A small wording fix that usually waits months for tickets, meetings and a release slot is ready for review in about five minutes.</li>
<li><strong>Cheap enough to try.</strong> A busy day of agent work costs less than a one-hour meeting of a dozen people.</li>
</ul>

<h2>Why we're hopeful</h2>
<p><strong>Fewer handoffs.</strong> Most delays in government software come from handoffs between teams, not hard problems. When the person who sees the problem can ask for the fix, the time between noticing and fixing shrinks.</p>
<p><strong>Everyone gets to build.</strong> Writers, designers and researchers change the product directly instead of filing a request and waiting. Engineers spend their time deciding what should be built and checking what was built, which is the part that most needs their judgment.</p>
<p><strong>People stay in charge.</strong> The agent proposes; people review and decide. Nothing ships without a person saying yes, and the agent never gets anyone further than their own access goes.</p>
<p><strong>The public gets the benefit.</strong> The point is not faster software for its own sake. It is that people who need help get it sooner, and that the time saved goes to the work only people can do: judgment, care and talking with the public.</p>

<h2>Why it's safe to use at work</h2>
<ul>
<li>Your team runs the server, on a Mac or Linux computer, and decides who can join.</li>
<li>Messages are encrypted from the app to your server.</li>
<li>The agent works only for the person asking, with that person's access.</li>
<li>Changes go through the same review your team already uses.</li>
</ul>

<h2>Your first day</h2>
<p>Start small. Ask <strong>@agent</strong> to explain a screen, reword a sentence or find where something lives. When it gets something right, ask for the next thing. When it gets something wrong, say what's wrong in plain words, the way you would to a colleague.</p>
<p><a class="button" href="/join">Join your team</a></p>
<p>Servant is free, open-source software under CC0. To run your own, see the <a href="https://github.com/slavingia/servant#quickstart">setup guide</a>. Servant is an independent open-source project and is not affiliated with any government agency.</p>`, footer, theme);
