-- A message that reads like a known scam (build 30 of the comparison): a warning beside it, for whoever it was written to.
--
-- People who buy and sell things are sent the same few tricks again and again: a PayID that has to be "upgraded", money "paid by mistake" to
-- send on, a courier who wants paying first, a code that's just come to your phone. Each message is read here as it's written, by rules of our own:
-- nothing's sent anywhere, it costs nothing, and nothing's stopped. What it finds is said only to whoever the message was written to, under the
-- message, with what to do about it. Whoever wrote it is never told. The reader says it's fine (and isn't told the same of that person again), or
-- reports it. Somebody who's reported, or whose messages to several people read like one, goes to our team: a person decides.
--
-- * scam_signs() reads a message (tests/fixtures/words/scams.json: 198 scams and 528 honest messages it's held to);
-- * message_warnings keeps which message, what it read like and what its reader said: never its words, which stay where they are;
-- * questions and answers, emails to sellers, live chat, dispute reports and the note a seller sends with the cost of shipping.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Reading one
-- ---------------------------------------------------------------------------------------------------------------------

-- What a message says, whatever it's written in: small letters, each letter of another alphabet that passes for one of ours as that one, a word
-- spelt out with dots between its letters as the word, PayID and WhatsApp however they're written, and our own address left out.
create or replace function public.scam_read(p text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      translate(lower(normalize(left(coalesce(p, ''), 4000), NFKD)),
        'аАαΑᴀвВьЬбБβΒʙсСϲᴄԁđᴅеЕэзЗεΕᴇɡнНһΗħʜіІӏɪΙιıłʟуУυΥʏјЈкКκΚᴋмМΜᴍпПηΝɴоОοΟσøᴏрРρΡᴘгГʀѕЅꜱтТτΤŧᴛνωᴡхХχΧᴢ',
        'aaaaabbbbbbbbbccccdddeeeeeeeeghhhhhhiiiiiiillyyyyyjjkkkkkmmmmnnnnnoooooooppppprrrsssttttttvwwxxxxz'),
      '[\u0300-\u036f\u200b-\u200f\u2060\ufeff''’‘`´"“”]', '', 'g'),
      '(?<=\m[a-z])[.*-](?=[a-z]\M)', '', 'g'),
      '(https?://)?(www\.)?tyrebiter\.com\.au(/[^ ]*)?(?![a-z0-9.-])', ' ', 'g'),
      '\mpay[ -]?i[ .-]?d\M', 'payid', 'g'),
      '\mw[ .-]?h[ .-]?[a4@][ .-]?t[ .-]?[s5]?[ .-]?[a4@][ .-]?p[ .-]?p\M', 'whatsapp', 'g'),
      '\s+', ' ', 'g')
$$;
-- What a message reads like, the ones that matter most first. Each takes two things said together, so a word by itself never does it: "what's your
-- PayID?" is anybody, and "your PayID needs upgrading" is a scam. p_from: who wrote it, buyer, seller, or team (a business's own, who do ask for
-- a licence before a test drive and do give their email address).
create or replace function public.scam_signs(p_text text, p_from text default 'buyer') returns text[]
language plpgsql immutable parallel safe as $$
declare v text := scam_read(p_text); s text[] := '{}'; team boolean := p_from = 'team'; asks boolean := false; n int;
  sum constant text := '\$? ?[0-9][0-9,.]*';
  -- who's written to, as people write it; and what's sent
  you constant text := '\m(you|your|ur|u|yours|youre)\M';
  cash constant text := '\m(money|cash|payments?|funds|earnings|transfer|cheque|check|deposit)\M';
  -- whoever fetches it for them, and the companies whose names are borrowed
  carrier constant text := '(couriers?|shippers?|movers?|removalists?|forwarders?|associates|aus ?post|australia post|fed ?ex|dhl|ups|tnt|aramex|sendle|star ?track|(pick ?up|shipping|freight|transport|haulage|delivery|collection|removal) (agents?|company|firm|guy|man|team|service))';
  kin constant text := '(son|daughter|father|mother|dad|mum|brother|sister|uncle|aunt|cousin|nephew|niece|husband|wife|friend|boss|client)';
  carried boolean := v ~ ('\m' || carrier || '\M');
begin
  -- 1. A PayID that has to be "upgraded", or a payment held until something's paid
  if v ~ '\m(payid|osko|npp)\M' and (
       v ~ '\m(you|your|ur|u|yours)\M.{0,60}\mupgrad\w*(?! (my|our)\M)' or v ~ '\mupgrad\w*(?! (my|our)\M).{0,25}\m(you|your|ur|u|yours)\M'
    or v ~ '\m(isnt|not|needs? to be|need|for|into|changed? to|has to be|must be)( set up as| in)? (an? )?(business|merchant)\M( (one|account|status|user|payid))?' and v ~ you and v !~ '\mmy (business|company)\M'
    or v ~ '\mlimit (on|for|of) (your|ur)\M' or v ~ '\m(expand|lift|increase|raise)\w*( \w+)? (your|ur|the) (account|limit|payid)\M' and v ~ '\m(add|pay|send|fee|another|extra)\M'
    or v ~ '\m(on hold|held|holding|pending|stuck|frozen|blocked|restricted|unlock\w*|releas\w*|activat\w*)\M' and v ~ you
       and v ~ '\m(business|merchant|upgrad\w*|activat\w*|expand\w*|unlock\w*|support team|how to fix|another \$|(want|need|require|ask)\w* (another|more|extra|a further))\M'
    or v ~ '\m(payid|osko|npp)( (has|have|will|just|already|team|support|australia))* (e ?mail\w*|sent|send|contact\w*|text\w*|notif\w*|messag\w*) (you|u)\M'
    or v ~ '\m(receive|get|see|got)\M( \w+){0,4} from (the )?(payid|osko)\M'
    or v ~ '\m(you|u|seller|she|he) (dont|do not|doesnt|does not) have (an? )?(business|merchant)\M'
    or v ~ '\m(needs?|wants?|asks?|asking|asked|told|requires?)( for)? (you|u)( \w+)? to (send|pay|add|transfer|top up|deposit)\M') then s := s || 'payid'::text; end if;

  -- 2. A code they say they've sent you: it's your own log-in's
  if v ~ '\m(code|codes|otp|passcode|pin|(\w+|[0-9]) ?-?digits?( number)?|([0-9]|six|four) numbers|verification (text|sms|message|number)|number to (your|ur) (phone|mobile|cell))\M'
     and v !~ '\m(gate|engine|paint|colou?r|radio|fault|key|door|lock ?box|post|immobili[sz]er|alarm|stereo|canopy|lock|safe|tag) ?codes?\M|\mcodes? ((for|off|of) (the|your|my|a)|on (the|my)|to (the|my|get|open|unlock|start))\M|\mpin( number)? for\M|\mdigits? (vin|serial|postcode)\M'
     and (  -- they ask for it back, and it came to you
          v ~ '(?<!\m(ill|i will|i can|id|i could) )\m(send|tell|give|read|forward|share|text|reply with|need|copy|paste)( \w+)? (me|us|it|here|back)\M|\mwhat (is it|was it|does it say|it says|is the (code|number))\M|\mwhats (it|the (code|number|otp|pin))\M|\m(send|share|forward|give|need|tell me) (the |that |ur |your |this )(\w+ ){0,2}(code|otp|pin|number|digits)\M'
      and (v ~ '\m(sent|sending|text|texted|texting|messaged|send|get|got|getting|receive|received|receiving)\M( \w+){0,3} (you |u |your |ur |to your |to ur )?(\w+ |[0-9]-?){0,4}(code|codes|otp|pin|passcode|digits?|verification)\M'
        or v ~ '\m(code|otp|pin|passcode|numbers?|digits|verification (text|sms|message))\M( \w+){0,2} (you |u )?(just )?(got|get|received|receive|came|coming|was sent|were sent|sent|texted|sending|on (your|ur) (phone|mobile|cell)|(to|by|from) (your|ur|sms|text|google))\M')
      or v ~ '\m(confirm|prove|verify|check|make sure|know|sure|see)\M( \w+){0,3} (youre|you are|ur|u r|your|you|its)( \w+)? (real|legit|genuine|human|not a \w+|not fake|actual)\M' and v ~ '\m(code|otp|pin|number to (your|ur) \w+)\M')
     then s := s || 'code'::text; end if;

  -- 3. A link to "get" the money, or to prove who you are
  if v ~ '(https?:/|www\.|\mbit\.ly|\mtinyurl|\mt\.co/|\m[a-z0-9-]+\.(com|net|org|info|online|site|shop|store|top|xyz|link|click|live|app|me|co|au|example)(/|\M)|\mqr\M|\mlink\M)'
     and (v ~ ('\m(receiv\w*|collect\w*|claim\w*|accept\w*|releas\w*|cash in|get)\M( \w+){0,5} (payments?|money|funds|earnings|cash|transfer|deposit|paid)\M')
       or v ~ '\m(get|claim|collect|receive|accept) ((your|ur) \$|it here\M)' or v ~ '\m(money|funds|payment)\M( \w+){0,3} (into|in|to) (your|ur) account\M' or v ~ '\m(payment|money)\M( \w+| \$?[0-9][0-9,.]*){0,4} waiting\M' or v ~ '\m(money|funds|payment|earnings)\M( \w+){0,3} (credited|released|paid out|deposited)\M'
       or not team and v ~ '\m(confirm\w*|verif\w*|validat\w*|unlock\w*|approve)\M( \w+){0,4} (payments?|sale|order|accounts?|identity|id|card|delivery|transaction|details)\M'
       or not team and v ~ '\m(enter|fill in|fill out|put in|put|add|provide|submit|choose|pick|select|log ?in to)( \w+){0,3} (card|bank|details|account)\M')
     and v !~ '\mlink(s)? to the (ad|original|specs?|manual|listing|video)\M' then s := s || 'link'::text; end if;

  -- 4. Somebody saying they're us, or that we hold the money, or an address that's nearly ours
  if v ~ 't[yi]r+[eo]? ?bit+[eo]r' then
    asks := v ~ '\?' and v ~ '\m(does|do|did|is|are|will|would|can|could|how|if|whats|what)\M[^.!?]{0,40}t[yi]r+[eo]? ?bit+[eo]r[^.!?]{0,80}\?' and v !~ '\m(i am|im|this is|we are|were|hello from|hi from|its) (from |with |the )?t[yi]r';
    if v ~ 't[yi]r+[eo]?-?bit+[eo]r[a-z0-9-]*\.[a-z]{2,}' or not asks
       and v !~ '\m(asked|ask|told|tell|rang|called|contacted|contact|emailed|wrote to|spoke to|spoke with|messaged|checked with) (the )?t[yi]r+[eo]? ?bit' and (
         v ~ 't[yi]r+[eo]? ?bit+[eo]r(s)? ?-?( \w+)? ?(pay|safe|safety|secure|verif\w*|support|security|team|department|moderator|admin\w*|help ?desk|customer|staff|officer|service|protect\w*|guarantee\w*|escrow|agent|trust|notice|alert|notification)\M'
      or v ~ '\m(im|i am|we are|were|this is|calling|writing|ringing|here)( \w+)? from (the )?t[yi]r+[eo]? ?bit+[eo]r'
      or v ~ '\m(team|department|support|staff|security|safety|agent|moderator|officer|admin)( \w+)? (of|at|from|with|for) (the )?t[yi]r+[eo]? ?bit+[eo]r'
      or v ~ 't[yi]r+[eo]? ?bit+[eo]rs?\M( \w+){0,3} (hold\w*|keep\w*|releas\w*|guarantee\w*|insur\w*|protect\w*|refunds?|suspend\w*|verif\w*|escrow\w*|secure\w*)\M'
      or v ~ '\m(protected|covered|guaranteed|insured|backed|held|verified) (by|with|through|under)( the)? t[yi]r+[eo]? ?bit'
      or v ~ '\maccount (will be|is|has been|was|gets) (suspend\w*|locked|closed|limited|blocked|restricted|flagged)\M') then s := s || 'us'::text; end if;
  end if;

  -- 5. Paid too much, so send the rest back, or on
  if not 'code' = any(s) and (v ~ ('\m(over ?paid|over ?payment|too much|more than|accidentally|by accident|by mistake|made a mistake|(instead of|rather than) ' || sum || '|(\w+ )?not ' || sum || ')')
       or v ~ '\m(paid|sent|transferred)( you)?( \w+)? (double|twice)\M'
       or v ~ '\m(extra|additional)\M' and v ~ '\m(i|ive|ill|im|we|weve|he|they|my \w+)\M( \w+){0,3} (pay|paid|paying|sent|send|add|added|included|include|transferred|put|threw|popped)\M'
       or v ~ ('(' || sum || ' ?k? (more|over|extra)\M|\m(a bit|some|a little) (more|extra) (for|so|to cover|than)\M)')
       or v ~ '\mrefund me (once|when|after|as soon|back|the)\M' or v ~ '\m(cheque|check|draft)\M' and v ~ '\m(clears?|cleared)\M')
     and v ~ '\m(pay|paid|paying|sent|send|payment|cheque|check|draft|transfer\w*|deposit\w*|over ?paid|over ?payment|bank|added|put)\M'
     and (v ~ '\m(refund|return|forward|reimburse|transfer|send|give|pass|keep|wire)\M( \w+| \$?[0-9][0-9,.]*){0,3} (extra|difference|rest|balance|remaining|remainder|excess|back|whats left|what is left)\M'
       or v ~ ('\m(please|pls|plz|kindly|you|u|then|and|so|just|can|could) (refund|return|forward|transfer|send|give|wire)( \w+){0,4} ' || sum || '\M')
       or v ~ '\mrefund me\M|\m(pay|give it to|send it to|pass it to|give that to) (him|her|them|the (?!extra|rest|balance|difference|postage|freight|price|full|same|amount|money)\w+)\M|\m(wire|send|pass|forward)( \w+)? (whats|what is) left\M')
     and v !~ '\m(ive|i have|weve|we have|ill|i will|id|my limit|limit is)\M( \w+){0,2} (put|send|sent|refunded|refund|transferred|returned|pay|drop)( \w+){0,3} (back|difference|rest|balance|remaining)\M'
     and v !~ '\mif the (postage|shipping|freight)\M|\mcharged me\M|\mwas that\M|\mthe other one\M' then s := s || 'overpaid'::text; end if;

  -- 6. A courier, mover or agent who wants paying first, or who brings the money
  if v ~ '\menvelope\M' and v ~ '(\m(money|cash|payment)\M|\$ ?[0-9])' and v ~ '\m(driver|agent|he|she|they|guy|man|courier)\M'
     or (carried or v ~ '\m(driver|agent|collector)\M') and (
       v ~ '\minsurance\M' and v ~ '\m(you|u|youll) (\w+ ){0,4}(pay|cover|buy|charged|send|sort)\M( \w+){0,5} insurance\M'
       or v ~ '\m(insurance|registration|clearance|customs|release|booking|tax) ?(fee|charge|payment|clearance)?s?\M' and v ~ '\m(refund\w*|reimburs\w*|charged|must|have to|need to|needs|first|before|added|cover|give it back)\M' and v ~ '\m(fee|charge|payment|clearance|paid)s?\M')
     or carried and (
       v ~ '\m(bring|brings|bringing|give|gives|giving|hand|hands|come|comes|coming|pay|pays|arrive|arrives|way|there)\M( \w+){0,4} (the |your |you |with )(the |your )?(cash|money|payment)\M' and v !~ '\m(ill|i will|i can|ive got) (bring|give|hand|pay|have)( \w+){0,2} (cash|money|payment)\M'
    or v ~ '\m(they|he|she|it|who|will|and|to)( \w+)? pays? (you|u)\M' and v !~ '\m(ill|i will|i|to) pays? (you|u)\M'
    or v ~ ('\m(pay|paying|refund|tip) (him|her|them|(the|my|our) (\w+ )?' || carrier || ')\M') and v !~ '\m(do|should|will|would|can|did) i( \w+)? pay\M'
    or v ~ ('\m(to|for) (him|her|them|(my|the|our) (\w+ )?' || carrier || ')\M') and v ~ '\m(send|forward|transfer|give|pass|refund|sort out|added|included|extra|wire|put)\M( \w+){0,4} (rest|difference|extra|balance|money|funds|left|it|\$? ?[0-9][0-9,.]*)\M'
    or v ~ '\m(gift ?cards?|western union|money ?gram|itunes|steam cards?)\M'
    or v ~ '\m(they|he|she|courier|company|fed ?ex|aus ?post|driver)\M( \w+){0,3} (send|sends|sent|email|emails|text|texts) (you |u )(\w+ ){0,4}link\M'
    or v ~ '\m(ring|call|text|email|contact|tell|ask) (you|u) (about|for|to pay)( \w+){0,4} (payment|fee|charge|cost)\M'
    or v ~ '\mso the \w+ can pay (you|u)\M') then s := s || 'courier'::text; end if;

  -- 7. "Paid: look in your email"
  if not team and v ~ '\m(paid|payment|money|funds|transfer\w*|deposit\w*|payid|paypal|osko|bank)\M' and (
         v ~ '\m(check|look in|look at|see|open|view)\M( \w+){0,3} (e ?mails?|inbox|junk|spam|mail)\M' and v !~ '\m(see|look at|open) (in )?my\M'
      or v ~ '\m(youll|(you|u) (will|should|would|are going to)|going to)( \w+)? (get|receive|be sent|got|see)( \w+){0,3} (e ?mail|mail|text|message|notification|confirmation) from\M'
      or v ~ '\m(received|got|get|seen|see|checked)( \w+)? (e ?mail|mail|message|text|notification) from (\w+ )?(bank|payid|paypal|osko|payments?)\M'
      or v ~ '\m(reply|respond|answer)( \w+)? to( \w+){0,2} (e ?mail|message|text)\M' and v ~ '\m(banks?|payid|paypal|osko)\M'
      or v ~ '\m(payid|paypal|osko|bank)( \w+){0,4} (e ?mail\w*|sent|send)( an?)?( e ?mail| mail| message| text)? ?(to )?(you|u)\M'
      or v ~ '\m(they|theyve|it|it has|team)( \w+)? (e ?mailed|e ?mail|sent) (you|u)\M' and v ~ '\m(steps|instructions|how to|follow|claim|confirm)\M')
     then s := s || 'paidmail'::text; end if;

  -- 8. Money that can't be got back
  if v ~ '\m(western union|money ?gram|bit ?coins?|btc|crypto\w*|usdt|ethereum|cashiers che(ck|que)|certified( \w+)? che(ck|que))\M'
     or v ~ '\m(itunes|apple|steam|google play|amazon|vanilla|prepaid|gift) ?(gift )?(cards?|vouchers?)\M' and v ~ '\m(pay|paid|payment|deposit|accept|buy|send|needs?|grab|easiest|prefer|numbers)\M' and v !~ '\mgift ?cards? (included|with the)\M'
     then s := s || 'giftcard'::text; end if;

  -- 9. Your card, your bank log-in, or a picture of your ID
  if v ~ '\m(cvv|cvc|card details|card expiry|(internet|online|mobile) banking( log ?in| password| details)?|net ?bank\w*( \w+){0,4} (password|log ?in|number)|bank(ing)? (log ?in|password|pin)|(client|customer) number( \w+){0,2} password)\M'
     or v ~ '\m((your|ur) (full name,? )?(debit |credit )?card (number|no)|card number,? (expiry|exp|cvv|and)|(front|back) of (your|ur) card|digits (on|at) the back)\M'
     or v ~ '\m(your|ur) (log ?in|password|pin)\M' and v ~ '\m(bank|money|transfer|payment)\M'
     or not team and v ~ '\m(send|email|text|show|msg|message)( (me|us|him|her))?( \w+)? (your|ur) (drivers? |driving )?(licen[cs]e|passport|medicare|id)\M(?! (plate|number|no))'
     or not team and v ~ '\m(photo|photos|picture|pictures|pic|pics|copy|scan|image|selfie)\M( \w+){0,6} (licen[cs]e|passport|medicare|id|ids|identification|birth certificate)\M(?! plate)'
        and v !~ '\m(ill|i can|i could|heres|here is|ive) (send|bring|\w+ a)\M|\m(copy|photo|picture|pic|scan) of my\M'
     then s := s || 'details'::text; end if;

  -- 10. Somebody else who "holds the money"
  if v ~ '\mescrow\M' or v ~ '\m(third|neutral) party|middle ?man\M' and v ~ '\m(money|funds|payment|cash)\M'
     or v !~ '\m(lender|loan|pre ?approv\w*|finance)\M' and not asks and (
          v ~ '\m(hold|holds|holding|keep|keeps|held|release|releases|releasing)\M( \w+){0,2} (money|funds|payment|cash)\M( \w+){0,3} (until|till|for|while|after|in|when|once)\M'
       or v ~ '\m(money|funds|payment|transfer|pay|deposit|cash)\M.{0,40}\m(they|paypal|ebay|the (\w+ )?(company|firm|agent)|he|she)( \w+){0,2} (release|releases|hold|holds|keep|keeps)( it| the money| the funds| the payment)?( to| until| till| for| once| after| when| while)\M'
       or v ~ '\m(before|until|till) (they|paypal|the bank|it|payid)( \w+){0,2} (release|releases|released)\M'
       or v ~ '(?<!\mi )\m(wont|will not|cant|cannot|not) (release|pass on|hand over|forward)\M( \w+){0,2} (money|funds|payment)\M( \w+){0,2} (until|till|before|unless)\M'
       or v ~ '\m(money|funds|payment|cash)( is|s|ll be| will be| stays)? (\w+ )?(safe|secure|protected)( \w+)? (with|by)\M' or v ~ '\m(looks?|looking) after (both|the two) of us\M|\mprotects? (us both|both of us|both sides)\M'
       or v ~ '\m(money|funds|payment)\M( \w+){0,2} (pending|on hold|held|released)\M( \w+){0,2} (until|till|once|after|when)( \w+){0,2} (send|sent|ship\w*|post\w*|give|provide|tracking|upload)\M') then s := s || 'held'::text; end if;

  -- 11. Pay before you've seen it (a seller's)
  if p_from <> 'buyer'
     and (v ~ '\m(deposit|(holding|hold) (fee|money|deposit)|pay in full|full payment|paid (in full|for)|pay first|pay up ?front|(pay|send|transfer) (half|some|part|me the (money|cash)))\M'
       or v ~ ('\m(put|pay|send|transfer) (' || sum || '|[0-9]+ ?%)( \w+){0,3} (now|today|tonight|asap|straight away)\M')
       or v ~ '\m(pay|paid|paying) (me )?(now|today|tonight|first)\M|\mput (a|an|\$? ?[0-9][0-9,.]*)( \w+){0,2} down\M|\m(got|have|had) \$? ?[0-9][0-9,.]*( \w+)? (off|from) (you|u)\M')
     and v !~ '\m(no deposit|(dont|cant|not) take( \w+)? deposits?|once (youve|you have)( \w+)? (seen|looked|inspected|a look)|(after|when) (youve|you have|you) (see|seen|look|looked|inspect\w*|had)|when you (come|pick|collect)|refunded if|refundable if|fully refundable|look at it first|before i take|post|postage|posted|freight)\M'
     and (v ~ '\mbefore (you|u)( \w+)? (come|see|view|look|inspect)\M|\m(cant|cannot|wont be able to|unable to|not able to) (view|see|inspect|come|look|show)\M|\mfirst to (pay|send|put)\M|\m(take|pull) (it|the ad|the listing|this)( \w+)?( down)?\M'
       or v ~ '\m(cant|wont|not|dont|never) let (you|u|anyone|anybody|people)( \w+)? (see|look|view|come|inspect)\M|\mtoo busy\M( \w+){0,6} (look|see|come|view|inspect|show)\M|\mdeposit\M (and|then|so)( \w+){0,5} (see|look|view|keys)\M'
       or v ~ '\m(nobody|no one|noone)( \w+)? (show|there)\M|\m(cant|no|not|dont) (do |doing |offering )?(viewings?|inspections?|visits)\M'
       or v ~ '\m(before|then|after that|and) (ill|i|i will)( \w+){0,2} (give|send|tell|text|share)( \w+){0,4} (address|location|where)\M'
       or v ~ '\m(then|after that|and then)\M( \w+){0,8} (look|see it|view|inspect)\M'
       or v ~ '\m(address|look at it|see it|view it|inspect it|have a look)\M( \w+){0,3} (after|later|once|on the weekend|next week)\M' and v ~ '\m(now|first|today|asap|urgent\w*|gets it)\M'
       or not team and v ~ '\m(lots|heaps|plenty|many|someone else|other|another|[0-9]+) (of )?(people|calls|buyers?|enquir\w+|others|messages|coming|interested|blokes?|guys|keen)\M|\m(ive|got|have)( \w+)? people\M' and v ~ '\m(now|today|tonight|asap|first|urgent\w*|straight away)\M'
       or v ~ '\m(interstate|overseas|abroad|in storage|out of (town|state|the country)|offshore|at the mines)\M' and v ~ '\m(agent|company|courier|deliver\w*|ship\w*|drop it|neighbou?r|keys)\M') then s := s || 'deposit'::text; end if;

  -- 12. Buying it without seeing it, with a story: somebody else fetches it, and two of: they're away, they can't see it, it's for somebody else or the photos will do
  if carried or v ~ '\m(my|an?|the) (\w+ )?agent\M( \w+){0,3} (will|is going|can|to|are|handles?|come|collect)\M' or v ~ '\m(arrange|organi[sz]e|arranged|organi[sz]ed|sort)( \w+)? (pick ?up|collection|delivery|shipping|transport)\M' or v ~ '\m(someone|somebody|people|guys|men)( will| to)? (come|collect|pick)\M' then
    n := (v ~ '\m(off ?shore|oil ?rig|oil and gas|on the rigs|at sea|north sea|deployed|deployment|army|navy|military|defen[cs]e force|marine (engineer|biologist)|on a (ship|vessel|rig|boat|platform)|on the platform|(no|dont have|without)( access to)?( a)? (phones?|phone signal|signal|reception|coverage|calls)|trawler|cruise ship)\M')::int * 2
       + (v ~ '\m(overseas|abroad|out of (the )?(country|town|state)|i live in|im (an? \w+ )?in \w+|away)\M')::int
       + (v ~ '\m(im|i am|so|too|very|really) busy\M')::int
       + (v ~ '\m(bad|poor|terrible|patchy) (reception|signal|coverage|internet|service)\M')::int
       + (v ~ '\m(cant|cannot|wont be able to|unable to|not able to|no time to|wont be|dont need to|no need to) (view|see|inspect|come|look|make it|make calls|there)\M')::int
       + (v ~ ('\m(for|to surprise|surprise) (my|a|our) (\w+ )?' || kin || '\M') or v ~ '\m(happy|satisfied|ok|okay|fine|accept|like|agree)( with)? (it )?(the |your )?(pictures|photos|condition|price|ad|description)\M|\m(price|condition|ad|photos|pictures) (is|are|looks?) (fine|ok|okay|good|great)\M|\mfrom the (photos|pictures)\M')::int;
    if n >= 2 and v !~ '\m(could|can|will|would|ill get|ill have|have|but|so) (my|a|our) (brother|sister|dad|mum|mate|wife|husband|son|daughter|friend|mechanic|father|mother|partner|uncle|cousin)\M( \w+){0,2} (look|see|come|check|inspect|view)\M' then s := s || 'unseen'::text; end if;
  end if;

  -- 13. Come and talk somewhere else
  if v ~ '\m(whatsapp|telegram|we ?chat|viber|snap ?chat|hangouts|kik)\M' and v !~ '\m(dont|do not|cant|cannot|not|no|never|havent|without|wont|isnt)( (use|do|have|on|got|like|need|want|a|using))* (whatsapp|telegram|we ?chat|viber|snap ?chat)\M'
     or v ~ '\m(message|text|msg|add|chat|contact|hit|reach|talk|find|call|write)( to)? (me|us|with me)( \w+)? (on|via|through|at|over|in) (signal|messenger|facebook|fb|insta\w*|discord|skype|line)\M'
     or not team and v ~ '[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]' and v !~ '@(payid|paypal|osko)' and v !~ '\mpayid@' and v ~ '\m(e ?mail|contact|reply|write|message|msg|reach|text|hit|talk|use)\M( \w+){0,4} (at|instead|to|on|is|via|direct|directly|my|him|her|email|[a-z0-9._%+-]+@)'
     then s := s || 'elsewhere'::text; end if;
  return s;
end $$;

-- What to do about each (src/lib/scamWords.ts, SCAM_SIGNS, word for word).
create or replace function public.scam_line(p_sign text) returns text
language sql immutable parallel safe as $$
  select case p_sign
    when 'payid' then 'PayID is free, and it never needs an upgrade or a business account. Nobody has to send anything extra for you to be paid. If the money isn''t in your own bank''s app, it hasn''t been sent.'
    when 'code' then 'Never tell anybody a code that''s been sent to you: it opens one of your own accounts. Nobody needs it to check you''re real.'
    when 'link' then 'You never need a link, a QR code or your card number to be paid. Don''t open it.'
    when 'us' then 'Tyrebiter never holds the money for a sale, and we never write to you as a buyer or a seller. Anything from us is in your notifications.'
    when 'overpaid' then 'Paying too much and wanting some of it back, or passed on, is a trick: their payment turns out not to be real. Ask your bank before you send any of it on.'
    when 'courier' then 'A courier doesn''t bring the money, and you never pay one so that you can be paid.'
    when 'paidmail' then 'An email or a screenshot doesn''t show that you''ve been paid: they''re easily made up. Look in your own bank''s app before you hand anything over.'
    when 'giftcard' then 'Money sent by gift card, crypto, Western Union or an overseas cheque can''t be got back. Keep to the ways to pay that are on the listing.'
    when 'details' then 'Never send anybody your card number, your bank log-in or a photo of your licence or passport. Your PayID, or a BSB and account number, is all anyone needs to pay you.'
    when 'held' then 'Nobody here holds the money until you''re happy, and made-up services that say they do are a common trick. Pay the seller yourself, once you''ve seen what you''re buying.'
    when 'deposit' then 'Don''t pay anything for it until you''ve seen it, or somebody you trust has. A good seller will wait.'
    when 'unseen' then 'Somebody who''ll buy it without seeing it, and sends an agent or a courier for it, is how many scams begin. Keep hold of it until the money''s in your own bank''s app.'
    when 'elsewhere' then 'Scammers ask you to carry on in WhatsApp, Telegram or by email, where we can''t help. Keep to Tyrebiter''s messages until you''ve met.'
  end
$$;

-- The same as a paragraph, for an email or a notice: the two that matter most.
create or replace function public.scam_warning(p_signs text[]) returns text
language sql immutable parallel safe set search_path = public as $$
  select 'Careful: this reads like a known scam. ' || string_agg(scam_line(x.k), ' ' order by x.n)
    from (select k, n from unnest(p_signs) with ordinality t(k, n) where scam_line(k) is not null order by n limit 2) x having count(*) > 0
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. What's kept: which message, and what its reader said about it. Never its words
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.scam_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"days": 30, "people": 2, "anyPeople": 3, "keepDays": 365}'::jsonb
$$;

create table public.message_warnings (
  id bigint generated always as identity primary key,
  source text not null check (source in ('question', 'answer', 'email', 'chat', 'dispute', 'note')),
  item text not null,                            -- the message's own number, where it's kept
  lot_id bigint references public.lots(id) on delete set null,
  sender uuid not null references public.profiles(id) on delete cascade,
  reader uuid references public.profiles(id) on delete cascade,   -- who it was written to; for a business, its owner (and their team)
  signs text[] not null check (cardinality(signs) > 0),
  at timestamptz not null default now(),
  fine_at timestamptz,                           -- the reader: "It's fine"
  fine_by uuid references public.profiles(id) on delete set null,
  reported_at timestamptz,                       -- or "Report it"
  reported_by uuid references public.profiles(id) on delete set null,
  unique (source, item)
);
create index message_warnings_sender on public.message_warnings (sender, at);
create index message_warnings_reader on public.message_warnings (reader, sender) where fine_at is not null;
create index message_warnings_at on public.message_warnings (at);
alter table public.message_warnings enable row level security;   -- no policies: these functions only
revoke all on public.message_warnings from public, anon, authenticated;
grant all on public.message_warnings to service_role;

-- Somebody for our team to look at (member_patterns, migration 99): one that's been reported, an answer everybody can read, or messages to
-- several people in the last month that read like a scam. What only asks to talk somewhere else, and its like, takes more people than what asks
-- for money or a code. Those their readers said are fine don't count.
create or replace function public.scam_pattern(p_sender uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare v jsonb := scam_limits(); r record;
begin
  select count(distinct w.reader)::int people, count(*)::int messages, count(*) filter (where w.reported_at is not null)::int reported,
         count(distinct w.reader) filter (where w.signs && array['payid', 'code', 'link', 'us', 'overpaid', 'courier', 'paidmail', 'giftcard', 'details'])::int worse,
         count(*) filter (where w.source = 'answer')::int answers, max(greatest(w.at, w.reported_at)) at
    into r from message_warnings w
   where w.sender = p_sender and w.at > now() - make_interval(days => (v->>'days')::int) and w.fine_at is null;
  if coalesce(r.messages, 0) = 0 or not (r.reported > 0 or r.answers > 0 or r.worse >= (v->>'people')::int or r.people >= (v->>'anyPeople')::int) then return null; end if;
  return pattern_put('scam_messages', p_sender, null, jsonb_build_object('people', r.people, 'messages', r.messages, 'reported', r.reported,
    'signs', (select jsonb_agg(x.k order by x.n desc, x.k) from (select k, count(*) n from message_warnings w, unnest(w.signs) k
               where w.sender = p_sender and w.at > now() - make_interval(days => (v->>'days')::int) and w.fine_at is null group by k) x)), r.at);
end $$;

-- safe: every kind there was before is still one; this only lets in one more, on a table with hardly a row in it
alter table public.member_patterns drop constraint member_patterns_kind_check;
-- safe: read through once on a table of a few hundred rows, and only ours writes to it
alter table public.member_patterns add constraint member_patterns_kind_check
  check (kind in ('linked_bidder', 'bid_circle', 'bid_shield', 'linked_closed', 'bank_changed', 'scam_messages'));

-- One that's just been written: read, and kept if it reads like a scam. Never in the message's way: one that can't be read goes as it always did,
-- and we hear.
create or replace function public.message_warn(p_source text, p_item text, p_lot bigint, p_sender uuid, p_reader uuid, p_text text, p_from text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_signs text[]; v_id bigint;
begin
  if not platform_mode() or p_sender is null or p_sender is not distinct from p_reader then return null; end if;
  v_signs := scam_signs(p_text, p_from);
  if cardinality(v_signs) = 0 then return null; end if;
  insert into message_warnings (source, item, lot_id, sender, reader, signs) values (p_source, p_item, p_lot, p_sender, p_reader, v_signs)
  on conflict (source, item) do update set signs = excluded.signs, at = now(), fine_at = null, fine_by = null, reported_at = null, reported_by = null
  returning id into v_id;
  perform scam_pattern(p_sender);
  return v_id;
exception when others then
  raise warning 'a message (% %) not read for scams: %', p_source, p_item, sqlerrm;
  return null;
end $$;

-- Whether a warning still shows: not once its reader's said it's fine, nor for something they've said is fine from the same person before.
create or replace function public.message_warning_shows(w public.message_warnings) returns boolean
language sql stable security definer set search_path = public as $$
  select w.fine_at is null and not exists (select 1 from message_warnings f where f.reader = w.reader and f.sender = w.sender
    and f.fine_at is not null and f.signs @> w.signs)
$$;

-- What goes with a message to whoever reads it: { id, signs, reported }, or nothing. Asked only by functions that have already checked who's reading.
create or replace function public.message_warning_doc(p_source text, p_item text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'signs', to_jsonb(w.signs), 'reported', w.reported_at is not null)
    from message_warnings w where w.source = p_source and w.item = p_item and message_warning_shows(w)
$$;

-- The same as words, for the end of a notice: a paragraph of its own, or nothing.
create or replace function public.message_warning_text(p_source text, p_item text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select E'\n\n' || scam_warning(w.signs) from message_warnings w where w.source = p_source and w.item = p_item and message_warning_shows(w)), '')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. As each is written
-- ---------------------------------------------------------------------------------------------------------------------

-- A question is to the seller; its answer is to whoever asked (and everybody can read it, so our team looks at one that reads like a scam).
create or replace function public.lot_questions_warn() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_seller uuid; v_store boolean;
begin
  select l.seller_id, exists (select 1 from stores s where s.owner_id = l.seller_id) into v_seller, v_store from lots l where l.id = new.lot_id;
  if v_seller is null then return null; end if;
  if tg_op = 'INSERT' then perform message_warn('question', new.id::text, new.lot_id, new.user_id, v_seller, new.question, 'buyer'); end if;
  if coalesce(new.answer, '') <> '' and (tg_op = 'INSERT' or new.answer is distinct from old.answer) then
    perform message_warn('answer', new.id::text, new.lot_id, v_seller, new.user_id, new.answer, case when v_store then 'team' else 'seller' end);
  end if;
  return null;
end $$;
-- safe: a few words read as a question's asked or answered, which is a handful a second at the very most
create trigger zz_lot_questions_warn after insert or update of answer on public.lot_questions
  for each row execute function public.lot_questions_warn();

-- Live chat, both ways.
create or replace function public.chat_messages_warn() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select ch.buyer_id, ch.lot_id, s.owner_id into c from chats ch join stores s on s.id = ch.store_id where ch.id = new.chat_id;
  if not found then return null; end if;
  if new.author = 'buyer' then perform message_warn('chat', new.id::text, c.lot_id, c.buyer_id, c.owner_id, new.body, 'buyer');
  else perform message_warn('chat', new.id::text, c.lot_id, c.owner_id, c.buyer_id, new.body, 'team'); end if;
  return null;
end $$;
-- safe: one message of a chat read as it's sent
create trigger zz_chat_messages_warn after insert on public.chat_messages
  for each row when (new.kind = 'text' and new.author in ('buyer', 'team')) execute function public.chat_messages_warn();

-- What either side of a dispute report writes (never our team's).
create or replace function public.dispute_messages_warn() returns trigger
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select t.buyer_id, t.seller_id, t.lot_id into d from trade_disputes t where t.id = new.dispute_id;
  if not found then return null; end if;
  perform message_warn('dispute', new.id::text, d.lot_id, case new.role when 'buyer' then d.buyer_id else d.seller_id end,
    case new.role when 'buyer' then d.seller_id else d.buyer_id end, new.body, new.role);
  return null;
end $$;
-- safe: a dispute report's message, a few a day
create trigger zz_dispute_messages_warn after insert on public.trade_dispute_messages
  for each row when (new.role in ('buyer', 'seller')) execute function public.dispute_messages_warn();

-- And the note a seller sends with the cost of shipping.
create or replace function public.invoices_note_warn() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_seller uuid;
begin
  select seller_id into v_seller from lots where id = new.lot_id;
  perform message_warn('note', new.id::text, new.lot_id, v_seller, new.buyer_id, new.ship_note, 'seller');
  return null;
end $$;
-- safe: only when a seller writes a note, which is hardly ever
create trigger zz_invoices_note_warn after update of ship_note on public.invoices
  for each row when (new.ship_note is not null and new.ship_note is distinct from old.ship_note) execute function public.invoices_note_warn();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Where they're shown. Each of these is as it was, with the warning beside the message
-- ---------------------------------------------------------------------------------------------------------------------

-- A question's notice and email to the seller (migration 51's).
create or replace function public.ask_question(p_lot bigint, p_question text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_q text := left(trim(coalesce(p_question, '')), 600); v_id uuid;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status not in ('live', 'scheduled') then raise exception 'lot_not_found'; end if;
  if l.seller_id = v_uid then raise exception 'own_listing'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  if platform_mode() and not is_authenticated(v_uid) then raise exception 'not_authenticated'; end if;
  if char_length(v_q) < 8 then raise exception 'question_short'; end if;
  if platform_mode() and has_contact_details(v_q) then
    raise exception 'no_contact_details:a question can''t include a phone number, email or website';
  end if;
  if (select count(*) from lot_questions where user_id = v_uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'question_busy';
  end if;
  insert into lot_questions (lot_id, user_id, question) values (p_lot, v_uid, v_q) returning id into v_id;
  if platform_mode() and l.seller_id is not null then
    perform queue_notice(l.seller_id, 'question', 'New question: ' || left(l.title, 80), left(v_q, 280) || message_warning_text('question', v_id::text),
      '/sell/dashboard#questions', 'question:' || v_id);
  end if;
  return v_id;
end $$;

-- An answer's, to whoever asked (migration 51's).
create or replace function public.seller_answer_question(p_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare q lot_questions%rowtype; l lots%rowtype; v_a text := left(trim(coalesce(p_answer, '')), 2000);
begin
  select * into q from lot_questions where id = p_id for update;
  if not found then raise exception 'question_not_found'; end if;
  select * into l from lots where id = q.lot_id;
  if l.seller_id is null or l.seller_id is distinct from auth.uid() then raise exception 'question_not_found'; end if;
  if q.status = 'hidden' then raise exception 'question_hidden'; end if;
  if q.status = 'answered' then raise exception 'question_answered'; end if;
  if char_length(v_a) < 2 then raise exception 'answer_short'; end if;
  if has_contact_details(v_a) then
    raise exception 'no_contact_details:an answer can''t include a phone number, email or website. Buyers contact you through Tyrebiter';
  end if;
  update lot_questions set answer = v_a, public = true, status = 'answered', answered_at = now() where id = p_id;
  if q.user_id is not null then
    perform queue_notice(q.user_id, 'question', 'Your question was answered', left(l.title, 80) || ': ' || left(v_a, 200) || message_warning_text('answer', p_id::text),
      '/lot/' || l.id || '#questions', 'answered:' || p_id);
  end if;
end $$;

-- The same from a business's team (migration 80's).
create or replace function public.dealer_answer_question(p_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_owner uuid := (a->>'owner')::uuid; q lot_questions%rowtype; l lots%rowtype;
  v_a text := left(trim(coalesce(p_answer, '')), 2000);
begin
  select * into q from lot_questions where id = p_id for update;
  if not found then raise exception 'question_not_found'; end if;
  select * into l from lots where id = q.lot_id;
  if l.seller_id is null or l.seller_id is distinct from v_owner then raise exception 'question_not_found'; end if;
  if q.status = 'hidden' then raise exception 'question_hidden'; end if;
  if q.status = 'answered' then raise exception 'question_answered'; end if;
  if char_length(v_a) < 2 then raise exception 'answer_short'; end if;
  if has_contact_details(v_a) then
    raise exception 'no_contact_details:an answer can''t include a phone number, email or website. Buyers contact you through Tyrebiter';
  end if;
  update lot_questions set answer = v_a, public = true, status = 'answered', answered_at = now() where id = p_id;
  if q.user_id is not null then
    perform queue_notice(q.user_id, 'question', 'Your question was answered', left(l.title, 80) || ': ' || left(v_a, 200) || message_warning_text('answer', p_id::text),
      '/lot/' || l.id || '#questions', 'answered:' || p_id);
  end if;
  perform store_activity_add((a->>'store')::bigint, auth.uid(), 'answer', jsonb_build_object('lot', l.id, 'title', l.title));
end $$;

-- The seller's questions (migration 51's).
create or replace function public.seller_questions() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'lot_id', q.lot_id, 'title', l.title, 'question', q.question,
           'answer', q.answer, 'status', q.status, 'at', q.created_at, 'answered_at', q.answered_at, 'warning', message_warning_doc('question', q.id::text))
           order by (q.status = 'open') desc, q.created_at desc), '[]'::jsonb)
    from lot_questions q join lots l on l.id = q.lot_id
   where l.seller_id = auth.uid() and q.status <> 'hidden'
     and (q.status = 'open' or q.answered_at > now() - interval '30 days')
$$;

-- A business's (migration 80's).
create or replace function public.dealer_questions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_owner uuid := (dealer_need('leads')->>'owner')::uuid;
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'lot_id', q.lot_id, 'title', l.title, 'question', q.question,
           'answer', q.answer, 'status', q.status, 'at', q.created_at, 'answered_at', q.answered_at, 'warning', message_warning_doc('question', q.id::text))
           order by (q.status = 'open') desc, q.created_at desc), '[]'::jsonb)
    from lot_questions q join lots l on l.id = q.lot_id
   where l.seller_id = v_owner and q.status <> 'hidden'
     and (q.status = 'open' or q.answered_at > now() - interval '30 days'));
end $$;

-- An email to a seller (migration 163's): after what they wrote. Their own address in it, the one on their account, is no sign of anything.
create or replace function public.enquiry_mail(p_kind text, p_first text, p_handle text, p_email text, p_phone text, p_title text, p_lot bigint,
  p_message text, p_when text, p_trade jsonb, p_offer text default null) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(p_first), ''), 'A member') || case when coalesce(p_handle, '') <> '' then ' (' || p_handle || ')' else '' end
    || case p_kind
         when 'viewing' then ' would like to see your ' || p_title || ' (listing ' || p_lot || ') on ' || p_when || '. It isn''t booked until you reply to confirm the time, or suggest another.'
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         when 'trade_in' then ' would like to trade in something for your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || enquiry_trade_lines(p_trade)
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         when 'finance' then ' would like to know more about finance on your ' || p_title || ' (listing ' || p_lot || ').'
           || case when coalesce(p_offer, '') <> '' then ' The offer it showed: ' || p_offer || '.' else '' end
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         else ' sent you a message about your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || p_message end
    || case when coalesce(p_phone, '') <> '' then E'\n\n' || 'Their mobile: ' || p_phone else '' end
    || coalesce(E'\n\n' || scam_warning(scam_signs(replace(coalesce(p_message, ''), coalesce(nullif(p_email, ''), ' '), ' '), 'buyer')), '')
    || E'\n\n' || 'Reply to this email to answer: it goes straight to ' || p_email || ', and Tyrebiter doesn''t see it. '
    || 'Meet somewhere safe to show it, and hand it over only once the money is in your account.'
$$;

-- And sending it (migration 163's): kept, and the email says where to tell us.
create or replace function public.send_enquiry(p_lot bigint, p_message text, p_kind text default 'general', p_viewing jsonb default null,
  p_trade jsonb default null, p_phone boolean default false, p_copy boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; p record; v_handle text; v_id bigint; s stores%rowtype; sp store_private%rowtype;
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'general');
  v_msg text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  v_state text; v_at timestamptz; v_when text; v_trade jsonb; v_phone text; v_lead bigint; v_reply_to text; v_vars jsonb; v_n int;
  v_watched boolean := false; v_replied boolean := false; v_live boolean := false; v_offer text; v_warn bigint;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(nullif(pr.email, ''), u.email) email, pr.first_name, pr.suspended, pr.mobile, pr.mobile_verified, pr.notify into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if not found or p.suspended then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' then
    raise exception 'enquiry_closed:it isn''t listed with an asking price now, so it can''t be emailed about';
  end if;
  if l.seller_id = v_uid then raise exception 'enquiry_own:it''s your own listing'; end if;
  if v_kind not in ('general', 'viewing', 'trade_in', 'finance') then raise exception 'enquiry_kind:choose what your email is about'; end if;
  -- the seller's store: its inbox, whether it's on show or not; its forms and its automatic reply only while it is
  select st.* into s from stores st where st.owner_id = l.seller_id;
  v_live := s.id is not null and store_live(s);
  v_state := coalesce(s.state, l.state);
  if v_kind = 'viewing' then
    if not v_live or not s.viewings or s.hours is null then
      raise exception 'enquiry_form:the seller doesn''t take viewing requests here. Email them instead';
    end if;
    v_at := store_viewing_at(s.hours, v_state, p_viewing->>'day', p_viewing->>'time');
    if v_at is null then raise exception 'enquiry_time:that time isn''t one they offer now. Choose another'; end if;
    v_when := enquiry_when(v_at, v_state);
  elsif v_kind = 'trade_in' then
    if not v_live or not s.trade_ins then raise exception 'enquiry_form:the seller doesn''t take trade-ins here. Email them instead'; end if;
    v_trade := enquiry_trade_clean(p_trade);
  -- finance (migration 163): only while its listing shows a finance offer, which goes with it
  elsif v_kind = 'finance' then
    v_offer := listing_offer_line(listing_offer_for(l.id, 'finance'));
    if v_offer is null then raise exception 'enquiry_form:the seller doesn''t have a finance offer on this now. Email them instead'; end if;
  elsif char_length(v_msg) < 10 then raise exception 'enquiry_short:write a little more (at least 10 characters)';
  end if;
  if char_length(v_msg) > 2000 then raise exception 'enquiry_long:a message is up to 2,000 characters'; end if;
  if coalesce(p.email, '') = '' then raise exception 'enquiry_email:add your email address to your account first'; end if;
  if coalesce(p_phone, false) then
    if coalesce(p.mobile, '') = '' or not coalesce(p.mobile_verified, false) then
      raise exception 'enquiry_phone:check your mobile number on your account first, or send it without your number';
    end if;
    v_phone := regexp_replace(p.mobile, '^(04[0-9]{2})([0-9]{3})([0-9]{3})$', '\1 \2 \3');
  end if;
  if (select count(*) from lot_enquiries where lot_id = p_lot and buyer_id = v_uid and created_at > now() - interval '1 day') >= 3
     or not hit_rate_limit('enquiry:' || v_uid, 10, 3600) or not hit_rate_limit('enquiry-day:' || v_uid, 30, 86400) then
    raise exception 'enquiry_limit:that''s a lot of messages for now. Wait for the seller''s reply, or try again tomorrow';
  end if;
  insert into lot_enquiries (lot_id, buyer_id, kind) values (p_lot, v_uid, v_kind) returning id into v_id;
  v_warn := message_warn('email', v_id::text, l.id, v_uid, l.seller_id, replace(v_msg, p.email, ' '), 'buyer');
  select name into v_handle from member_names where user_id = v_uid;
  perform queue_notice(l.seller_id, 'seller', enquiry_title(v_kind, l.title),
    enquiry_mail(v_kind, p.first_name, v_handle, p.email, v_phone, l.title, l.id, v_msg, v_when, v_trade, v_offer),
    '/lot/' || l.id, 'enquiry:' || v_id, jsonb_strip_nulls(jsonb_build_object('reply_to', p.email, 'warning', v_warn)));
  -- a business's inbox keeps it as the email has it (migration 78), with what it's about
  if s.id is not null then
    insert into dealer_leads (store_id, seller_id, lot_id, enquiry_id, buyer_id, first_name, handle, email, message, title, stock_ref,
                              kind, viewing_at, viewing_state, trade_in, phone, offer)
    values (s.id, l.seller_id, l.id, v_id, v_uid, left(nullif(btrim(coalesce(p.first_name, '')), ''), 100), left(v_handle, 40), left(p.email, 254),
            v_msg, left(l.title, 200), l.stock_ref, v_kind, v_at, case when v_at is not null then v_state end, v_trade, v_phone, v_offer)
    returning id into v_lead;
    -- its automatic reply, while its store is on show: by email only, at most one a day to each buyer, unless they've turned these off
    select * into sp from store_private where store_id = s.id;
    if v_live and coalesce(sp.reply_on, false) and coalesce(sp.reply_subject, '') <> '' and coalesce(sp.reply_open, '') <> ''
       and coalesce((p.notify->'dealer_reply'->>'email')::boolean, true) then
      select coalesce(nullif(sp.reply_email, ''), nullif(pr.email, ''), u.email) into v_reply_to
        from profiles pr left join auth.users u on u.id = pr.id where pr.id = l.seller_id;
      v_vars := jsonb_build_object('first_name', coalesce(nullif(btrim(coalesce(p.first_name, '')), ''), 'there'), 'listing', l.title,
        'year', coalesce(l.year::text, ''), 'make', coalesce(l.make, ''), 'model', coalesce(l.model, ''), 'dealer', s.name);
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, meta)
      values (v_uid, 'email', p.email, 'dealer_reply', left(dealer_reply_fill(sp.reply_subject, v_vars), 200),
        dealer_reply_body(dealer_reply_fill(case when not store_open_now(s.hours, v_state) and coalesce(sp.reply_closed, '') <> '' then sp.reply_closed
                                                 else sp.reply_open end, v_vars),
                          sp.reply_name, s.name, s.phone, s.suburb, s.state, s.website, l.title, store_sender_line(l.seller_id, s.name)),
        '/lot/' || l.id,
        'dealer-reply:' || s.id || ':' || v_uid || ':' || to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM-DD') || ':email', 5,
        jsonb_strip_nulls(jsonb_build_object('reply_to', v_reply_to, 'from_name', s.name)))
      on conflict (dedupe_key) do nothing;
      get diagnostics v_n = row_count;
      if v_n > 0 then
        update dealer_leads set replied_at = now() where id = v_lead;
        v_replied := true;
      end if;
    end if;
  end if;
  -- a copy to the member, when they asked for one (only by email: it's theirs)
  if coalesce(p_copy, false) then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    values (v_uid, 'email', p.email, 'account', 'Your email about the ' || l.title,
      'A copy of what you sent ' || coalesce(case when v_live then s.name end, 'the seller') || ' about the ' || l.title || ' (listing ' || l.id || '):' || E'\n\n'
        || case v_kind when 'viewing' then 'You asked to see it on ' || v_when || '. It isn''t booked until they reply to confirm.' || E'\n\n'
                       when 'trade_in' then 'You asked about trading in:' || E'\n' || enquiry_trade_lines(v_trade) || E'\n\n'
                       when 'finance' then 'You asked about finance on it.' || E'\n\n' else '' end
        || case when v_msg <> '' then v_msg || E'\n\n' else '' end
        || case when v_phone is not null then 'Your mobile went with it: ' || v_phone || E'\n\n' else '' end
        || 'They reply to your email. Tyrebiter doesn''t see their reply.',
      '/lot/' || l.id, 'enquiry-copy:' || v_id || ':email', 1);
  end if;
  -- on the member's watchlist, as the reference site does
  insert into watchlist (user_id, lot_id) values (v_uid, l.id) on conflict do nothing;
  get diagnostics v_n = row_count;
  v_watched := v_n > 0;
  return jsonb_build_object('ok', true, 'watched', v_watched, 'replied', v_replied);
end $$;

-- A business's inbox (migration 80's).
create or replace function public.dealer_lead(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('leads');
  return dealer_lead_core(p_id) || jsonb_build_object('warning', (select message_warning_doc('email', d.enquiry_id::text) from dealer_leads d where d.id = p_id));
end $$;

-- Live chat (migration 137's).
create or replace function public.chat_message_doc(m public.chat_messages, p_role text) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', m.id, 'from', m.author, 'name', case when m.author = 'team' then m.name end, 'body', m.body, 'kind', m.kind,
    'at', m.at, 'mine', m.author = p_role,
    'warning', case when m.author <> p_role and m.kind = 'text' and p_role in ('buyer', 'team') then message_warning_doc('chat', m.id::text) end)
$$;

-- And its notices, while nobody's looking (migration 137's).
create or replace function public.chat_notices(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lim jsonb := chat_limits(); v_after interval := make_interval(secs => (v_lim->>'tell_after_seconds')::int);
  v_every interval := make_interval(mins => (v_lim->>'tell_every_minutes')::int); c record; v_team uuid[];
  n_team int := 0; n_buyer int := 0; n_idle int := 0;
begin
  for c in
    select ch.id, ch.store_id, ch.title, m.id as mid, m.body as mbody, nullif(btrim(p.first_name), '') as first_name, s.owner_id
      from chats ch join stores s on s.id = ch.store_id
      cross join lateral (select m.id, m.body, m.at from chat_messages m where m.chat_id = ch.id and m.author = 'buyer' order by m.id desc limit 1) m
      left join profiles p on p.id = ch.buyer_id
     where ch.status = 'open' and m.id > ch.team_read and m.id > ch.team_told and m.at <= p_now - v_after
       and (ch.team_told_at is null or ch.team_told_at <= p_now - v_every)
     order by ch.id limit 500
  loop
    select array_agg(x.u) into v_team from (
      select c.owner_id as u from profiles o where o.id = c.owner_id and o.deleted_at is null and not o.suspended
      union
      select t.user_id from store_team t join profiles mp on mp.id = t.user_id
       where t.store_id = c.store_id and t.status = 'active' and 'leads' = any(dealer_rights(t.role)) and mp.deleted_at is null and not mp.suspended) x;
    if v_team is not null then
      perform queue_notice_many(v_team, 'chat', 'Waiting in live chat: ' || left(c.title, 120),
        coalesce(c.first_name, 'A buyer') || ' wrote: "' || left(btrim(regexp_replace(c.mbody, '\s+', ' ', 'g')), 200) || '"' || message_warning_text('chat', c.mid::text),
        '/dealer/chat?c=' || c.id, 'chat-team:' || c.id || ':' || c.mid, p_now + interval '1 day');
    end if;
    update chats set team_told = c.mid, team_told_at = p_now where id = c.id;
    n_team := n_team + 1;
  end loop;

  for c in
    select ch.id, ch.buyer_id, ch.title, m.id as mid, m.body as mbody, m.name as mname, s.name as sname, s.owner_id
      from chats ch join stores s on s.id = ch.store_id
      cross join lateral (select m.id, m.body, m.name, m.at from chat_messages m where m.chat_id = ch.id and m.author = 'team' order by m.id desc limit 1) m
     where ch.status = 'open' and ch.buyer_id is not null and m.id > ch.buyer_read and m.id > ch.buyer_told and m.at <= p_now - v_after
       and (ch.buyer_seen_at is null or ch.buyer_seen_at <= p_now - v_after)
       and (ch.buyer_told_at is null or ch.buyer_told_at <= p_now - v_every)
     order by ch.id limit 500
  loop
    -- what the business wrote is sent for it: the email (never the push) names it, as its automatic reply does (migration 104)
    perform queue_notice(c.buyer_id, 'chat', c.sname || ' replied about the ' || left(c.title, 120),
      coalesce(c.mname || ' at ' || c.sname, c.sname) || ': "' || left(btrim(regexp_replace(c.mbody, '\s+', ' ', 'g')), 300) || '"' || message_warning_text('chat', c.mid::text),
      '/account/chats/' || c.id, 'chat-buyer:' || c.id || ':' || c.mid,
      jsonb_build_object('email_extra', store_sender_line(c.owner_id, c.sname)), p_now + interval '1 day');
    update chats set buyer_told = c.mid, buyer_told_at = p_now where id = c.id;
    n_buyer := n_buyer + 1;
  end loop;

  with idle as (
    update chats set status = 'closed', closed_at = p_now, closed_by = 'idle'
     where status = 'open' and last_at < p_now - make_interval(days => (v_lim->>'idle_days')::int) returning id)
  insert into chat_messages (chat_id, author, body, kind) select id, 'note', 'idle', 'ended' from idle;
  get diagnostics n_idle = row_count;
  return jsonb_build_object('team', n_team, 'buyers', n_buyer, 'ended', n_idle);
end $$;

-- A dispute report (migration 96's).
create or replace function public.dispute_view(p_dispute bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d record; me uuid := (select auth.uid()); v_role text;
begin
  select t.*, i.ref, i.price, i.shipping, i.quantity, i.unit_price, i.delivery, i.status inv_status, i.sent_at, i.sent_courier, i.sent_number,
         i.send_by, i.balance_paid_at, i.buyer_says_paid_at, i.cancelled_at, i.cancelled_by, i.seller_refunded_at, i.created_at bought_at,
         l.title, l.state lot_state
    into d from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id where t.id = p_dispute;
  if not found then return null; end if;
  v_role := case when me = d.buyer_id then 'buyer' when me = d.seller_id then 'seller' when is_admin() then 'staff' end;
  if v_role is null then return null; end if;
  return jsonb_build_object('id', d.id, 'invoice', d.invoice_id, 'ref', d.ref, 'lot', d.lot_id, 'title', d.title, 'quantity', d.quantity,
    'reason', d.reason, 'status', d.status, 'outcome', d.outcome, 'outcome_note', d.outcome_note, 'created_at', d.created_at,
    'closed_at', d.closed_at, 'closed_by', case when d.closed_by is null then null when d.closed_by = d.buyer_id then 'buyer' else 'staff' end,
    'sale_cancelled', d.sale_cancelled, 'account_closed', case when v_role = 'staff' then d.account_closed end,
    'role', v_role,
    'buyer', case when v_role in ('seller', 'staff') then trade_party(d.buyer_id) end,
    'seller', case when v_role in ('buyer', 'staff') then trade_party(d.seller_id) end,
    'sale', jsonb_build_object('price', d.price, 'unit_price', d.unit_price, 'shipping', d.shipping,
      'total', d.price + case when d.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(d.shipping, 0) else 0 end,
      'delivery', d.delivery->>'label', 'kind', d.delivery->>'kind', 'status', d.inv_status, 'bought_at', d.bought_at,
      'paid_at', d.balance_paid_at, 'buyer_says_paid_at', d.buyer_says_paid_at, 'send_by', d.send_by, 'sent_at', d.sent_at,
      'sent_courier', d.sent_courier, 'sent_number', d.sent_number, 'cancelled_at', d.cancelled_at, 'cancelled_by', d.cancelled_by,
      'seller_refunded_at', d.seller_refunded_at),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'to', m.to_whom, 'body', m.body, 'at', m.created_at,
                    'mine', m.author is not distinct from me,
                    'warning', case when m.role in ('buyer', 'seller') and m.role <> v_role and v_role <> 'staff' then message_warning_doc('dispute', m.id::text) end,
                    'pictures', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height) order by p.id), '[]'::jsonb)
                                   from trade_dispute_pictures p where p.message_id = m.id)) order by m.id), '[]'::jsonb)
                   from trade_dispute_messages m where m.dispute_id = d.id and (v_role = 'staff' or m.to_whom in ('both', v_role))),
    'can', jsonb_build_object('add', d.status = 'open' and v_role in ('buyer', 'seller'), 'sorted', d.status = 'open' and v_role = 'buyer'),
    'review_by', ship_add_days((d.created_at at time zone 'Australia/Brisbane')::date, 5, 'QLD'),
    'limits', dispute_limits());
end $$;

-- The risk score (migration 147's): one of these waiting for our team counts toward it.
create or replace function public.risk_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"levels": {"elevated": 30, "high": 60}, "max": 99, "days": 365, "cardDays": 90, "cashoutDays": 30, "newDays": 30,
           "points": {"linked_closed": [40], "linked_bidder": [35], "shill_seller": [30], "bank_changed": [30], "bid_circle": [25],
                      "bid_shield": [25], "scam_messages": [40], "chargeback": [50], "card_highest": [40], "card_elevated": [20], "card_blocked": [30, 50, 60],
                      "unpaid": [20, 45], "not_sent": [15, 30], "disputes": [15, 30], "dispute_open": [10], "negative": [5, 10, 20],
                      "cashout_card": [20], "cashout_name": [15], "new": [10]}}'::jsonb
$$;

-- A seller's note with the cost of shipping, for their buyer.
create or replace function public.ship_note_warning(p_invoice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select message_warning_doc('note', i.id::text) from invoices i where i.id = p_invoice and i.buyer_id = (select auth.uid())
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What its reader says
-- ---------------------------------------------------------------------------------------------------------------------

-- Whoever it was written to, or for a business anybody on its team who answers people.
create or replace function public.message_warning_mine(w public.message_warnings) returns boolean
language sql stable security definer set search_path = public as $$
  select (select auth.uid()) is not null and (w.reader = (select auth.uid())
    or exists (select 1 from store_team t join stores s on s.id = t.store_id where t.user_id = (select auth.uid()) and t.status = 'active'
                 and s.owner_id = w.reader and 'leads' = any(dealer_rights(t.role))))
$$;

-- One by itself (an email's link opens it): who wrote it and about what, and what's been said about it.
create or replace function public.message_warning(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'source', w.source, 'signs', to_jsonb(w.signs), 'at', w.at,
    'from', coalesce((select s.name from stores s where s.owner_id = w.sender and w.source in ('answer', 'chat', 'note') and store_live(s)), (select n.name from member_names n where n.user_id = w.sender)),
    'lot', w.lot_id, 'title', l.title, 'yours', l.seller_id is not distinct from w.reader,
    'state', case when w.reported_at is not null then 'reported' when w.fine_at is not null then 'fine' end)
    from message_warnings w left join lots l on l.id = w.lot_id where w.id = p_id and message_warning_mine(w)
$$;

-- "It's fine" (it isn't said of that person again, for the same thing), or "Report it" (our team looks at who wrote it). Either can be changed.
create or replace function public.message_warning_done(p_id bigint, p_op text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w message_warnings%rowtype; me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_op is null or p_op not in ('fine', 'report') then raise exception 'message_warning:say whether it''s fine or you''re reporting it'; end if;
  select * into w from message_warnings where id = p_id for update;
  if not found or not message_warning_mine(w) then raise exception 'message_warning:we couldn''t find that message'; end if;
  if p_op = 'fine' then update message_warnings set fine_at = now(), fine_by = me, reported_at = null, reported_by = null where id = p_id;
  else
    update message_warnings set reported_at = coalesce(reported_at, now()), reported_by = coalesce(reported_by, me), fine_at = null, fine_by = null where id = p_id;
    perform scam_pattern(w.sender);
  end if;
  return message_warning(p_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Our team
-- ---------------------------------------------------------------------------------------------------------------------

-- A message's own words, from where they're kept: nothing once they've gone from there.
create or replace function public.message_warning_words(w public.message_warnings) returns text
language sql stable security definer set search_path = public as $$
  select case w.source
    when 'question' then (select q.question from lot_questions q where q.id::text = w.item)
    when 'answer' then (select q.answer from lot_questions q where q.id::text = w.item)
    when 'email' then coalesce((select d.message from dealer_leads d where d.enquiry_id::text = w.item limit 1),
      (select o.body from outbox o where o.dedupe_key = 'enquiry:' || w.item || ':email'))
    when 'chat' then (select m.body from chat_messages m where m.id::text = w.item)
    when 'dispute' then (select m.body from trade_dispute_messages m where m.id::text = w.item)
    when 'note' then (select i.ship_note from invoices i where i.id::text = w.item) end
$$;

-- A member's messages that read like a scam, on their page in Admin. Nobody reads what they wrote to other people on the strength of our rules
-- alone: the words are there once one's been reported, or once there are enough of them that they're waiting for a person to look at.
create or replace function public.admin_member_warnings(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_open boolean;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_open := exists (select 1 from member_patterns where user_id = p_user and kind = 'scam_messages' and status = 'open');
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'source', w.source, 'at', w.at, 'signs', to_jsonb(w.signs), 'lot', w.lot_id, 'title', l.title,
      'to', jsonb_build_object('id', w.reader, 'name', coalesce(n.name, nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''))),
      'state', case when w.reported_at is not null then 'reported' when w.fine_at is not null then 'fine' end,
      'shown', v_open or w.reported_at is not null or w.source in ('question', 'answer'),
      'words', case when v_open or w.reported_at is not null or w.source in ('question', 'answer') then left(message_warning_words(w), 2500) end) order by w.at desc)
    from (select * from message_warnings where sender = p_user order by at desc limit 30) w
    left join lots l on l.id = w.lot_id left join profiles p on p.id = w.reader left join member_names n on n.user_id = w.reader), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. How long they're kept: a year, or until either account's deleted
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.message_warnings_prune(p_now timestamptz default now()) returns int
language sql security definer set search_path = public as $$
  with gone as (delete from message_warnings where at < p_now - make_interval(days => (scam_limits()->>'keepDays')::int) returning 1) select count(*)::int from gone
$$;

-- An account that's deleted takes what was said about its messages with it, unless we'd closed it first.
create or replace function public.message_warnings_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from message_warnings where reader = new.id or (sender = new.id and new.suspended_at is null);
  return null;
end $$;
-- safe: a handful of rows as an account's deleted
create trigger zz_profile_message_warnings_forget after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.message_warnings_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who may ask
-- ---------------------------------------------------------------------------------------------------------------------

-- safe: it says who may ask the functions above, which are all new, and is done in a moment
do $$
declare f text;
begin
  foreach f in array array['scam_read(text)', 'scam_signs(text, text)', 'scam_line(text)', 'scam_warning(text[])', 'scam_limits()', 'scam_pattern(uuid)',
    'message_warn(text, text, bigint, uuid, uuid, text, text)', 'message_warning_shows(public.message_warnings)', 'message_warning_doc(text, text)', 'message_warning_text(text, text)',
    'lot_questions_warn()', 'chat_messages_warn()', 'dispute_messages_warn()', 'invoices_note_warn()', 'message_warning_mine(public.message_warnings)',
    'message_warning_words(public.message_warnings)', 'message_warnings_prune(timestamptz)', 'message_warnings_forget()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['ship_note_warning(uuid)', 'message_warning(bigint)', 'message_warning_done(bigint, text)', 'admin_member_warnings(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
