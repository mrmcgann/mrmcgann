-- =====================================================================================================================
-- Safety and fuel ratings on car listings, with a safety filter (migration 158; register section 112; docs/ecosystem-plan.md,
-- stage 6, part 35). Rory, 28 December 2026: "And then build 9".
--
-- The reference site shows a car's safety rating on its listing (out of five stars, from its country's transport agency), with
-- its fuel use, a yearly fuel cost and its carbon emissions, and search has a filter for the fewest stars to show. Here:
--
--   * Safety: the Used Car Safety Ratings, worked out by the Monash University Accident Research Centre from police-reported
--     crashes in Australia and New Zealand. Transport for NSW publishes the 2021 update as open data under the Creative
--     Commons Attribution licence, so that's the edition loaded here (scripts/safety-ratings-sql.mjs wrote the rows below and
--     says what we changed). Newer editions and ANCAP's own ratings need their owners' yes first (register section 112); a
--     newer one is a later migration with its own edition number.
--   * A rating is for one generation of a model, and in the year one takes over from another both were sold. So a listing is
--     matched by its make, model, kind and year, and by the series it names ("VE", "PX"); when it could still be either of
--     two rated differently, buyers see both, and the filter goes by the lower.
--   * Fuel: the Australian Government's Green Vehicle Guide, read through the service it gives businesses (IFuelGuide in the
--     API). Nothing's kept or shown until it's connected.
--   * lots.safety and safety_top are the database's alone: whatever a listing's sent with, the trigger works them out.
--
-- The functions written out again at the end are the newest ones with only these changes: tests/unit/ratings.test.mjs.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The ratings (an open list, as the places are: anyone reads it, nobody writes it)
-- ---------------------------------------------------------------------------------------------------------------------
-- a make or model to match on: its letters and numbers, so "BT-50", "bt50" and "BT 50" are one
create or replace function public.rating_key(t text) returns text
language sql immutable parallel safe set search_path = public as $$
  select regexp_replace(lower(coalesce(t, '')), '[^a-z0-9]+', '', 'g')
$$;
-- what a listing says, as whole words in capitals with a space each side, so a series is found as a word (" VE ")
create or replace function public.rating_words(t text) returns text
language sql immutable parallel safe set search_path = public as $$
  select ' ' || btrim(regexp_replace(upper(coalesce(t, '')), '[^A-Z0-9]+', ' ', 'g')) || ' '
$$;

create table if not exists public.safety_ratings (
  id int generated always as identity primary key,
  edition smallint not null check (edition between 2000 and 2100),
  code text,                                              -- the file's own code for the model
  grp text,                                               -- the size of car it's compared with ("Small", "SUV - Medium")
  make text not null, model text not null, series text,   -- as Tyrebiter writes them, and the series the file names
  make_key text generated always as (rating_key(make)) stored,
  model_key text generated always as (rating_key(model)) stored,
  sold_from smallint not null, sold_to smallint not null, -- the years the file gives
  first_year smallint not null, last_year smallint not null, -- the years only it was sold (or another rated one was)
  kinds text[],                                           -- only these kinds of car; null: any
  codes text[],                                           -- words that say it's this one ("VE", "PX")
  must boolean not null default false,                    -- only when the listing says one of them
  overall smallint check (overall between 1 and 5),       -- editions from 2022 on lead with an overall rating
  driver smallint check (driver between 1 and 5),         -- how it protects its driver (the 2021 edition's rating)
  others smallint check (others between 1 and 5),         -- how it protects everyone else
  avoid smallint check (avoid between 1 and 5),           -- how it avoids a crash, against others its size
  pick boolean not null default false,                    -- one of its edition's "Safer Picks"
  constraint safety_ratings_years check (sold_from <= sold_to and first_year between sold_from and sold_to and last_year between first_year and sold_to),
  constraint safety_ratings_must check (not must or codes is not null)
);
create index if not exists safety_ratings_model on public.safety_ratings (edition, make_key, model_key);
alter table public.safety_ratings enable row level security;
drop policy if exists safety_ratings_read on public.safety_ratings;
create policy safety_ratings_read on public.safety_ratings for select using (true);
revoke all on public.safety_ratings from public, anon, authenticated;
grant select on public.safety_ratings to anon, authenticated;
grant all on public.safety_ratings to service_role;

-- each rated model as one of ours, from scripts/safety-ratings-sql.mjs (Used Car Safety Ratings, 2021 update, Transport for NSW,
-- Creative Commons Attribution)
delete from public.safety_ratings where edition = 2021;
insert into public.safety_ratings (edition, code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick)
select 2021, v.code, v.grp, v.make, v.model, v.series, v.sold_from, v.sold_to, v.first_year, v.last_year, v.kinds::text[], v.codes::text[], v.must, v.driver, v.others, v.avoid, v.pick
from (values
('AUD C01','Medium','Audi','A4',null,1995,2001,1995,2001,null,'{B5}',false,2,5,3,false),
('AUD C02','Medium','Audi','A4',null,2001,2008,2001,2008,null,'{B6,B7}',false,4,4,2,false),
('AUD C03','Medium','Audi','A4','B8',2008,2015,2008,2014,null,'{B8}',false,5,5,4,true),
('AUD C03','Medium','Audi','S4','B8',2008,2015,2009,2014,null,'{B8}',false,5,5,4,true),
('AUD C03','Medium','Audi','RS4','B8',2008,2015,2009,2014,null,'{B8}',false,5,5,4,true),
('AUD C03','Medium','Audi','A4 Allroad','B8',2008,2015,2009,2014,null,'{B8}',false,5,5,4,true),
('AUD D02','Small','Audi','A3',null,2004,2013,2005,2013,null,null,false,5,5,4,true),
('AUD D03','Small','Audi','A3',null,2013,2019,2013,2019,null,null,false,5,null,5,true),
('AUD D03','Small','Audi','RS3',null,2013,2019,2014,2019,null,null,false,5,null,5,true),
('AUD D03','Small','Audi','S3',null,2013,2019,2014,2019,null,null,false,5,null,5,true),
('AUD G01','SUV - Large','Audi','Q7',null,2006,2014,2006,2014,null,null,false,5,null,3,true),
('AUD J01','SUV - Medium','Audi','Q5',null,2009,2016,2009,2016,null,null,false,5,null,5,true),
('AUD J01','SUV - Medium','Audi','SQ5',null,2009,2016,2009,2016,null,null,false,5,null,5,true),
('BMW 101','Small','BMW','1 Series',null,2004,2013,2004,2013,null,'{E81,E82,E87,E88}',false,4,5,4,false),
('BMW 102','Small','BMW','1 Series',null,2011,2019,2011,2018,null,'{F20,F21}',false,5,null,5,true),
('BMW 301','Medium','BMW','3 Series',null,1982,1991,1983,1991,null,'{E30}',false,1,null,null,false),
('BMW 302','Medium','BMW','3 Series',null,1992,1998,1992,1998,null,'{E36}',false,1,null,null,false),
('BMW 303','Medium','BMW','3 Series',null,1999,2006,1999,2006,null,'{E46}',false,2,3,2,false),
('BMW 304','Medium','BMW','3 Series',null,2005,2013,2005,2011,null,'{E90,E91,E92,E93}',false,4,4,3,false),
('BMW 503','Large','BMW','5 Series',null,1996,2003,1997,2003,null,'{E39}',false,4,4,2,false),
('BMW 504','Large','BMW','5 Series',null,2003,2010,2003,2009,null,'{E60,E61}',false,4,null,3,false),
('BMWX302','SUV - Medium','BMW','X3',null,2010,2017,2011,2016,null,'{F25}',false,5,null,5,true),
('BMWX501','SUV - Large','BMW','X5',null,2001,2006,2001,2006,null,'{E53}',false,5,null,4,true),
('BMWX502','SUV - Large','BMW','X5',null,2007,2013,2007,2012,null,'{E70}',false,5,null,4,true),
('DAE B01','Small','Daewoo','Cielo',null,1995,1997,1995,1997,null,null,false,1,null,null,false),
('DAE D01','Small','Daewoo','Nubira',null,1997,2003,1997,2003,null,null,false,1,4,2,false),
('DAE E01','Small','Daewoo','Lanos',null,1997,2003,1997,2003,null,null,false,1,3,3,false),
('DAI A02','Light','Daihatsu','Charade',null,1987,1992,1988,1992,null,null,false,1,null,null,false),
('DAI A03','Light','Daihatsu','Charade',null,1993,2000,1993,2000,null,null,false,1,4,4,false),
('DAI F01','Small','Daihatsu','Applause',null,1989,1999,1989,1999,null,null,false,1,null,null,false),
('DAI L01','Light','Daihatsu','Sirion',null,1998,2004,1998,2003,null,null,false,1,5,1,false),
('DAI L01','Light','Daihatsu','Storia',null,1998,2004,1998,2003,null,null,false,1,5,1,false),
('FOR G01','Small','Ford','Laser',null,1991,1994,1992,1994,null,null,false,1,null,null,false),
('FOR G02','Small','Ford','Laser',null,1995,1997,1995,1996,null,null,false,1,null,null,false),
('FOR J01','Light','Ford','Festiva',null,1994,2001,1995,2001,null,null,false,1,3,3,false),
('FOR J02','Light','Ford','Fiesta',null,2004,2008,2004,2008,null,'{WP,WQ}',false,1,3,3,false),
('FOR J03','Light','Ford','Fiesta',null,2009,2018,2009,2018,null,'{WS,WT,WZ}',false,2,4,4,false),
('FOR K01','Medium','Ford','Mondeo',null,1995,2001,1995,2001,null,'{HA,HB,HC,HD,HE}',false,2,3,2,false),
('FOR K02','Medium','Ford','Mondeo',null,2007,2015,2007,2014,null,'{MA,MB,MC}',false,4,2,2,false),
('FOR O01','Large','Ford','Falcon','XE/XF',1982,1988,1983,1988,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{XE,XF}',false,1,null,null,false),
('FOR O02','Large','Ford','Falcon','EA/EB Series I',1988,1992,1988,1992,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{EA,EB}',false,1,null,null,false),
('FOR O03','Large','Ford','Falcon','EB Series II/ED',1992,1994,1992,1994,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{EB,ED}',false,1,null,null,false),
('FOR O04','Large','Ford','Falcon','EF/EL',1994,1998,1994,1998,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{EF,EL}',false,1,null,null,false),
('FOR O05','Large','Ford','Falcon','AU',1998,2002,1998,2002,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{AU}',false,1,1,1,false),
('FOR O06','Large','Ford','Falcon','BA/BF',2002,2008,2002,2008,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{BA,BF}',false,3,1,1,false),
('FOR O07','Large','Ford','Falcon','FG/FG-X',2008,2016,2008,2016,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{FG,FGX}',false,5,3,1,false),
('FOR P01','Commercial - Van','Ford','Falcon',null,1982,1995,1983,1995,'{van}',null,false,1,null,null,false),
('FOR P01','Commercial - Van','Ford','Falcon Panel Van',null,1982,1995,1983,1995,null,null,false,1,null,null,false),
('FOR Q01','Commercial - Ute','Ford','Falcon Ute',null,1982,1995,1983,1995,null,'{XF,XG}',false,1,null,null,false),
('FOR Q01','Commercial - Ute','Ford','Falcon',null,1982,1995,1983,1995,'{ute}','{XF,XG}',false,1,null,null,false),
('FOR Q03','Commercial - Ute','Ford','Falcon Ute','AU',2000,2002,2001,2002,null,'{AU}',false,2,1,1,false),
('FOR Q03','Commercial - Ute','Ford','Falcon','AU',2000,2002,2001,2002,'{ute}','{AU}',false,2,1,1,false),
('FOR Q04','Commercial - Ute','Ford','Falcon Ute','BA/BF',2003,2008,2003,2008,null,'{BA,BF}',false,3,2,1,false),
('FOR Q04','Commercial - Ute','Ford','Falcon','BA/BF',2003,2008,2003,2008,'{ute}','{BA,BF}',false,3,2,1,false),
('FOR Q05','Commercial - Ute','Ford','Falcon Ute','FG/FG-X',2008,2016,2008,2016,null,'{FG,FGX}',false,4,2,1,false),
('FOR Q05','Commercial - Ute','Ford','Falcon','FG/FG-X',2008,2016,2008,2016,'{ute}','{FG,FGX}',false,4,2,1,false),
('FOR R01','Large','Ford','Fairlane',null,1982,1987,1983,1987,null,null,false,1,null,null,false),
('FOR R01','Large','Ford','LTD',null,1982,1987,1983,1987,null,null,false,1,null,null,false),
('FOR R02','Large','Ford','Fairlane',null,1988,1994,1988,1994,null,null,false,1,null,null,false),
('FOR R02','Large','Ford','LTD',null,1988,1994,1988,1994,null,null,false,1,null,null,false),
('FOR R03','Large','Ford','Fairlane',null,1995,1998,1995,1998,null,null,false,1,null,null,false),
('FOR R03','Large','Ford','LTD',null,1995,1998,1995,1998,null,null,false,1,null,null,false),
('FOR R04','Large','Ford','Fairlane','AU',1999,2002,1999,2002,null,'{AU}',false,1,3,null,false),
('FOR R04','Large','Ford','LTD','AU',1999,2002,1999,2002,null,'{AU}',false,1,3,null,false),
('FOR R05','Large','Ford','Fairlane','BA/BF',2003,2007,2003,2007,null,'{BA,BF}',false,2,2,null,false),
('FOR R05','Large','Ford','LTD','BA/BF',2003,2007,2003,2007,null,'{BA,BF}',false,2,2,null,false),
('FOR S02','Commercial - Van','Ford','Transit',null,2001,2007,2002,2005,null,null,false,4,null,1,false),
('FOR U01','SUV - Medium','Ford','Territory',null,2004,2010,2004,2010,null,'{SX,SY}',false,4,1,4,false),
('FOR U02','SUV - Medium','Ford','Territory',null,2011,2016,2011,2016,null,'{SZ}',false,5,3,5,false),
('FOR V01','Small','Ford','Focus',null,2002,2005,2002,2005,null,'{LR}',false,2,3,1,false),
('FOR V02','Small','Ford','Focus',null,2005,2012,2005,2012,null,'{LS,LT,LV}',false,3,3,3,false),
('FOR V04','Small','Ford','Focus',null,2012,2018,2012,2017,null,'{LW,LZ}',false,4,3,4,false),
('FOR W02','SUV - Medium','Ford','Kuga',null,2013,2016,2014,2016,null,'{TF}',false,5,null,5,true),
('HOL C01','Small','Holden','Gemini',null,1982,1984,1983,1983,null,null,false,1,null,null,false),
('HOL D03','Large','Holden','Statesman','VR/VS',1994,1998,1995,1998,null,'{VR,VS}',false,1,null,null,false),
('HOL D03','Large','Holden','Caprice','VR/VS',1994,1998,1995,1998,null,'{VR,VS}',false,1,null,null,false),
('HOL D04','Large','Holden','Statesman','WH',1999,2003,1999,2003,null,'{WH}',false,1,1,1,false),
('HOL D04','Large','Holden','Caprice','WH',1999,2003,1999,2003,null,'{WH}',false,1,1,1,false),
('HOL D05','Large','Holden','Statesman','WK/WL',2003,2006,2003,2006,null,'{WK,WL}',false,3,null,1,false),
('HOL D05','Large','Holden','Caprice','WK/WL',2003,2006,2003,2006,null,'{WK,WL}',false,3,null,1,false),
('HOL D06','Large','Holden','Statesman','WM/WN',2006,2017,2006,2017,null,'{WM,WN}',false,4,3,null,false),
('HOL D06','Large','Holden','Caprice','WM/WN',2006,2017,2006,2017,null,'{WM,WN}',false,4,3,null,false),
('HOL E01','Large','Holden','Commodore','VB to VL',1982,1988,1982,1988,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VB,VC,VH,VK,VL}',false,1,null,null,false),
('HOL E02','Large','Holden','Commodore','VN/VP',1989,1993,1989,1993,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VN,VP}',false,1,null,null,false),
('HOL E02','Large','Toyota','Lexcen',null,1989,1993,1989,1993,null,'{VN,VP}',false,1,null,null,false),
('HOL E03','Large','Holden','Commodore','VR/VS',1993,1997,1993,1997,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VR,VS}',false,1,null,null,false),
('HOL E03','Large','Toyota','Lexcen',null,1993,1997,1993,1997,null,'{VR,VS}',false,1,null,null,false),
('HOL E04','Large','Holden','Commodore','VT/VX',1997,2002,1997,2002,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VT,VX}',false,1,1,1,false),
('HOL E05','Large','Holden','Commodore','VY/VZ',2002,2007,2002,2007,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VY,VZ}',false,2,1,1,false),
('HOL E06','Large','Holden','Commodore','VE',2006,2013,2006,2013,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VE}',false,4,2,2,false),
('HOL E07','Large','Holden','Commodore','VF',2013,2017,2013,2017,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{VF}',false,5,4,2,false),
('HOL F02','Commercial - Ute','Holden','Commodore Ute','VR/VS',1994,2000,1995,2000,null,'{VR,VS}',false,1,1,4,false),
('HOL F02','Commercial - Ute','Holden','Commodore','VR/VS',1994,2000,1995,2000,'{ute}','{VR,VS}',false,1,1,4,false),
('HOL F02','Commercial - Ute','Holden','Ute','VR/VS',1994,2000,1995,2000,null,'{VR,VS}',false,1,1,4,false),
('HOL F03','Commercial - Ute','Holden','Commodore Ute','VU',2000,2002,2000,2002,null,'{VU}',false,1,1,1,false),
('HOL F03','Commercial - Ute','Holden','Commodore','VU',2000,2002,2000,2002,'{ute}','{VU}',false,1,1,1,false),
('HOL F03','Commercial - Ute','Holden','Ute','VU',2000,2002,2000,2002,null,'{VU}',false,1,1,1,false),
('HOL F04','Commercial - Ute','Holden','Commodore Ute','VY/VZ',2002,2007,2002,2007,null,'{VY,VZ}',false,3,1,1,false),
('HOL F04','Commercial - Ute','Holden','Commodore','VY/VZ',2002,2007,2002,2007,'{ute}','{VY,VZ}',false,3,1,1,false),
('HOL F04','Commercial - Ute','Holden','Ute','VY/VZ',2002,2007,2002,2007,null,'{VY,VZ}',false,3,1,1,false),
('HOL F05','Commercial - Ute','Holden','Commodore Ute','VE',2007,2013,2007,2012,null,'{VE}',false,4,1,2,false),
('HOL F05','Commercial - Ute','Holden','Commodore','VE',2007,2013,2007,2012,'{ute}','{VE}',false,4,1,2,false),
('HOL F05','Commercial - Ute','Holden','Ute','VE',2007,2013,2007,2012,null,'{VE}',false,4,1,2,false),
('HOL G03','Commercial - Ute','Holden','Rodeo',null,1989,1995,1990,1995,null,null,false,1,null,null,false),
('HOL G03','Commercial - Ute','Isuzu','Pickup',null,1989,1995,1990,1994,null,null,false,1,null,null,false),
('HOL G04','Commercial - Ute','Holden','Rodeo',null,1996,1998,1996,1998,null,null,false,1,null,null,false),
('HOL G05','Commercial - Ute','Holden','Rodeo',null,1999,2002,1999,2002,null,null,false,1,1,2,false),
('HOL G06','Commercial - Ute','Holden','Rodeo',null,2003,2008,2003,2008,null,'{RA}',false,2,1,1,false),
('HOL H01','Commercial - Ute','Holden','Colorado',null,2008,2011,2008,2011,null,'{RC}',false,3,1,3,false),
('HOL H01','Commercial - Ute','Isuzu','D-Max',null,2008,2011,2008,2011,null,null,false,3,1,3,false),
('HOL H02','Commercial - Ute','Holden','Colorado',null,2012,2019,2012,2019,null,'{RG}',false,5,2,3,false),
('HOL I01','Medium','Holden','Camira',null,1982,1989,1982,1989,null,null,false,1,null,null,false),
('HOL J02','SUV - Medium','Holden','Jackaroo',null,1992,1997,1993,1997,null,null,false,1,null,null,false),
('HOL J02','SUV - Medium','Isuzu','Bighorn',null,1992,1997,1993,1997,null,null,false,1,null,null,false),
('HOL J03','SUV - Medium','Holden','Jackaroo',null,1998,2002,1998,2002,null,null,false,2,null,4,false),
('HOL J03','SUV - Medium','Isuzu','Bighorn',null,1998,2002,1998,2002,null,null,false,2,null,4,false),
('HOL N01','Light','Holden','Barina',null,1995,2000,1995,2000,null,'{SB}',false,1,4,4,false),
('HOL N02','Light','Holden','Barina',null,2005,2011,2005,2011,null,'{TK}',false,1,4,3,false),
('HOL N04','Light','Holden','Barina',null,2011,2018,2011,2018,null,'{TM}',false,2,5,4,false),
('HOL O01','Light','Holden','Barina','XC',2001,2012,2001,2005,null,'{XC}',false,1,3,3,false),
('HOL O01','Light','Holden','Combo',null,2001,2012,2001,2012,null,null,false,1,3,3,false),
('HOL Q01','Small','Holden','Astra',null,1996,1998,1996,1998,null,'{TR}',false,1,null,null,false),
('HOL Q02','Small','Holden','Astra',null,1998,2006,1998,2006,null,'{TS}',false,1,3,2,false),
('HOL Q03','Small','Holden','Astra',null,2004,2009,2004,2009,null,'{AH}',false,2,3,3,false),
('HOL R01','Medium','Holden','Vectra',null,1997,2003,1997,2003,null,'{JR,JS}',false,1,2,2,false),
('HOL R02','Medium','Holden','Vectra',null,2003,2005,2003,2005,null,'{ZC}',false,3,null,3,false),
('HOL S01','Large','Holden','Monaro',null,2001,2005,2001,2005,null,null,false,2,null,4,false),
('HOL U02','Small','Holden','Cruze',null,2009,2016,2009,2016,null,'{JG,JH}',false,3,3,3,false),
('HOL W01','Small','Holden','Viva',null,2005,2009,2005,2009,null,null,false,2,4,1,false),
('HOL Y01','SUV - Medium','Holden','Captiva',null,2006,2018,2006,2018,null,null,false,3,2,4,false),
('HON A02','Medium','Honda','Prelude',null,1983,1991,1984,1991,null,null,false,1,null,null,false),
('HON A03','Medium','Honda','Prelude',null,1992,1996,1992,1995,null,null,false,1,null,null,false),
('HON B02','Small','Honda','Civic',null,1984,1987,1985,1987,null,null,false,1,null,null,false),
('HON B03','Small','Honda','Civic',null,1988,1991,1988,1991,null,null,false,1,null,null,false),
('HON B04','Small','Honda','Civic',null,1992,1995,1992,1995,null,null,false,1,null,null,false),
('HON B05','Small','Honda','Civic',null,1996,2000,1996,2000,null,null,false,1,4,2,false),
('HON B06','Small','Honda','Civic',null,2001,2005,2001,2005,null,null,false,2,4,1,false),
('HON B07','Small','Honda','Civic',null,2006,2011,2006,2011,null,null,false,3,4,2,false),
('HON B08','Small','Honda','Civic',null,2012,2016,2012,2015,null,null,false,2,5,3,false),
('HON D01','Medium','Honda','Accord',null,1982,1985,1983,1985,null,null,false,1,null,null,false),
('HON D02','Medium','Honda','Accord',null,1986,1990,1986,1990,null,null,false,1,null,null,false),
('HON D03','Medium','Honda','Accord',null,1991,1993,1991,1993,null,null,false,1,null,null,false),
('HON D04','Medium','Honda','Accord',null,1994,1998,1994,1998,null,null,false,1,null,null,false),
('HON D05','Medium','Honda','Accord',null,1999,2002,1999,2002,null,null,false,3,3,1,false),
('HON D06','Medium','Honda','Accord',null,2003,2007,2003,2007,null,null,false,3,3,1,false),
('HON D07','Medium','Honda','Accord',null,2008,2013,2008,2012,null,null,false,4,null,2,false),
('HON E01','Medium','Honda','Accord Euro',null,2003,2008,2003,2008,null,null,false,3,3,2,false),
('HON E01','Medium','Honda','Accord','Euro',2003,2008,2003,2008,null,'{EURO}',true,3,3,2,false),
('HON E02','Medium','Honda','Accord Euro',null,2008,2015,2008,2015,null,null,false,3,5,3,false),
('HON E02','Medium','Honda','Accord','Euro',2008,2015,2008,2015,null,'{EURO}',true,3,5,3,false),
('HON G02','Light','Honda','City',null,2009,2013,2009,2013,null,null,false,4,null,1,false),
('HON H03','Small','Honda','Integra',null,1993,2001,1994,2000,null,null,false,1,3,5,false),
('HON L01','People Mover','Honda','Odyssey',null,1995,2000,1995,1999,null,null,false,2,null,3,false),
('HON L03','People Mover','Honda','Odyssey',null,2004,2009,2005,2008,null,null,false,4,4,2,false),
('HON M01','SUV - Medium','Honda','CR-V',null,1997,2001,1997,2001,null,null,false,2,3,3,false),
('HON M02','SUV - Medium','Honda','CR-V',null,2002,2006,2002,2006,null,null,false,4,4,3,false),
('HON M03','SUV - Medium','Honda','CR-V',null,2007,2012,2007,2012,null,null,false,4,3,4,false),
('HON M04','SUV - Medium','Honda','CR-V',null,2012,2017,2012,2016,null,null,false,4,5,4,false),
('HON P01','Light','Honda','Jazz',null,2002,2008,2002,2008,null,null,false,2,4,2,false),
('HON P01','Light','Honda','Fit',null,2002,2008,2002,2008,null,null,false,2,4,2,false),
('HON P02','Light','Honda','Jazz',null,2008,2014,2008,2013,null,null,false,2,5,3,false),
('HON P02','Light','Honda','Fit',null,2008,2014,2008,2013,null,null,false,2,5,3,false),
('HYU A02','Small','Hyundai','Excel',null,1990,1994,1991,1994,null,null,false,1,null,null,false),
('HYU A03','Small','Hyundai','Excel',null,1995,2000,1995,2000,null,null,false,1,3,2,false),
('HYU A03','Small','Hyundai','Accent',null,1995,2000,1996,2000,null,null,false,1,3,2,false),
('HYU B01','Medium','Hyundai','Sonata',null,1989,1997,1990,1997,null,null,false,1,null,null,false),
('HYU B02','Medium','Hyundai','Sonata',null,1998,2001,1998,2000,null,null,false,1,3,1,false),
('HYU E02','Small','Hyundai','Lantra',null,1996,2000,1997,2000,null,null,false,1,3,1,false),
('HYU G01','Small','Hyundai','Elantra',null,2000,2006,2000,2006,null,null,false,1,3,1,false),
('HYU G02','Small','Hyundai','Elantra',null,2006,2011,2006,2011,null,null,false,2,4,null,false),
('HYU G03','Small','Hyundai','Elantra',null,2011,2015,2011,2014,null,null,false,2,5,2,false),
('HYU I01','SUV - Medium','Hyundai','Santa Fe',null,2000,2006,2000,2006,null,null,false,4,null,2,false),
('HYU I02','SUV - Medium','Hyundai','Santa Fe',null,2006,2012,2006,2012,null,null,false,5,null,4,false),
('HYU I03','SUV - Medium','Hyundai','Santa Fe',null,2012,2018,2012,2017,null,null,false,5,null,4,true),
('HYU K01','Small','Hyundai','Accent',null,2000,2006,2000,2005,null,null,false,1,3,1,false),
('HYU K03','Small','Hyundai','Accent',null,2011,2019,2012,2019,null,null,false,3,4,2,false),
('HYU N01','Light','Hyundai','Getz',null,2002,2011,2002,2011,null,null,false,1,3,4,false),
('HYU O01','SUV - Small','Hyundai','Tucson',null,2004,2010,2004,2010,null,null,false,2,2,3,false),
('HYU O02','SUV - Small','Hyundai','ix35',null,2010,2015,2010,2015,null,null,false,4,4,4,false),
('HYU O03','SUV - Small','Hyundai','Tucson',null,2015,2019,2015,2019,null,null,false,4,null,3,false),
('HYU P01','Small','Hyundai','i30',null,2007,2012,2007,2012,null,'{FD}',false,3,4,4,false),
('HYU P02','Small','Hyundai','i30',null,2012,2017,2012,2016,null,'{GD}',false,3,5,4,false),
('HYU R01','Commercial - Van','Hyundai','iLoad',null,2008,2019,2008,2019,null,null,false,5,1,1,false),
('HYU U01','Light','Hyundai','i20',null,2010,2015,2010,2015,null,null,false,2,5,4,false),
('ISU B01','SUV - Large','Isuzu','MU-X',null,2013,2019,2013,2019,null,null,false,5,null,5,true),
('JAG H02','Large','Jaguar','XJ',null,2010,2019,2011,2019,null,null,false,2,1,5,false),
('JAG H02','Large','Jaguar','XJR',null,2010,2019,2011,2019,null,null,false,2,1,5,false),
('JEE A01','SUV - Medium','Jeep','Cherokee',null,1996,2000,1997,2000,null,null,false,2,1,3,false),
('JEE A02','SUV - Medium','Jeep','Cherokee',null,2001,2007,2001,2006,null,null,false,4,null,3,false),
('JEE B04','SUV - Large','Jeep','Grand Cherokee',null,2010,2019,2011,2019,null,null,false,5,null,4,true),
('JEE C02','SUV - Medium','Jeep','Wrangler',null,2007,2018,2008,2018,null,null,false,4,null,4,false),
('JEE F01','SUV - Small','Jeep','Compass',null,2007,2017,2007,2016,null,null,false,5,null,2,false),
('KIA A01','SUV - Small','Kia','Sportage',null,1998,2003,1999,2003,null,null,false,1,null,3,false),
('KIA A03','SUV - Small','Kia','Sportage',null,2010,2015,2011,2014,null,null,false,4,null,4,false),
('KIA E01','Light','Kia','Rio',null,2000,2005,2000,2005,null,null,false,1,4,2,false),
('KIA E02','Light','Kia','Rio',null,2005,2011,2005,2011,null,'{JB}',false,1,4,3,false),
('KIA E03','Light','Kia','Rio',null,2011,2016,2011,2015,null,'{UB}',false,3,5,4,false),
('KIA G01','People Mover','Kia','Carnival',null,1999,2006,1999,2006,null,null,false,3,null,5,false),
('KIA G02','People Mover','Kia','Carnival',null,2006,2011,2006,2011,null,null,false,4,null,4,false),
('KIA G03','People Mover','Kia','Carnival',null,2014,2019,2015,2019,null,null,false,5,null,5,false),
('KIA L01','SUV - Large','Kia','Sorento',null,2003,2009,2003,2008,null,'{BL}',false,3,null,2,false),
('KIA M01','Small','Kia','Cerato',null,2004,2008,2004,2008,null,'{LD}',false,1,3,1,false),
('KIA M02','Small','Kia','Cerato',null,2009,2013,2009,2013,null,'{TD}',false,2,5,3,false),
('KIA M03','Small','Kia','Cerato',null,2013,2018,2013,2017,null,'{YD}',false,4,5,3,false),
('LDR B01','SUV - Large','Land Rover','Discovery',null,1991,2002,1991,2002,null,null,false,3,2,4,false),
('LDR B04','SUV - Large','Land Rover','Discovery 4',null,2009,2016,2009,2016,null,null,false,5,null,5,false),
('LDR B04','SUV - Large','Land Rover','Discovery',null,2009,2016,2010,2016,null,null,false,5,null,5,false),
('LEX D01','Medium','Lexus','IS200',null,1999,2004,1999,2004,null,null,false,3,3,3,false),
('LEX D01','Medium','Lexus','IS300',null,1999,2004,1999,2004,null,null,false,3,3,3,false),
('LEX D01','Medium','Lexus','IS',null,1999,2004,1999,2004,null,null,false,3,3,3,false),
('LEX I02','SUV - Medium','Lexus','RX',null,2009,2015,2010,2014,null,null,false,5,null,3,false),
('LEX I02','SUV - Medium','Lexus','RX270',null,2009,2015,2010,2014,null,null,false,5,null,3,false),
('LEX I02','SUV - Medium','Lexus','RX350',null,2009,2015,2010,2014,null,null,false,5,null,3,false),
('LEX I02','SUV - Medium','Lexus','RX400h',null,2009,2015,2010,2014,null,null,false,5,null,3,false),
('LEX I02','SUV - Medium','Lexus','RX450h',null,2009,2015,2010,2014,null,null,false,5,null,3,false),
('LEX K01','Medium','Lexus','IS',null,2005,2013,2005,2012,null,null,false,4,5,3,false),
('LEX K01','Medium','Lexus','IS250',null,2005,2013,2005,2012,null,null,false,4,5,3,false),
('LEX K01','Medium','Lexus','IS350',null,2005,2013,2005,2012,null,null,false,4,5,3,false),
('LEX K01','Medium','Lexus','IS F',null,2005,2013,2005,2012,null,null,false,4,5,3,false),
('MAZ A01','Small','Ford','Laser',null,1982,1988,1983,1987,null,null,false,1,null,null,false),
('MAZ A01','Small','Mazda','323',null,1982,1988,1983,1987,null,null,false,1,null,null,false),
('MAZ A01','Small','Mazda','Familia',null,1982,1988,1983,1987,null,null,false,1,null,null,false),
('MAZ A02','Small','Mazda','323',null,1990,1993,1991,1992,null,null,false,1,null,null,false),
('MAZ A02','Small','Mazda','Familia',null,1990,1993,1991,1992,null,null,false,1,null,null,false),
('MAZ A02','Small','Mazda','Lantis',null,1990,1993,1991,1992,null,null,false,1,null,null,false),
('MAZ A03','Small','Mazda','323',null,1995,1998,1996,1998,null,null,false,1,null,null,false),
('MAZ A03','Small','Mazda','Familia',null,1995,1998,1996,1997,null,null,false,1,null,null,false),
('MAZ A03','Small','Mazda','Lantis',null,1995,1998,1996,1997,null,null,false,1,null,null,false),
('MAZ A04','Small','Ford','Laser',null,1999,2003,2000,2003,null,null,false,1,3,2,false),
('MAZ A04','Small','Mazda','323',null,1999,2003,1999,2003,null,null,false,1,3,2,false),
('MAZ B01','Medium','Ford','Telstar',null,1983,1986,1984,1985,null,null,false,1,null,null,false),
('MAZ B01','Medium','Mazda','626',null,1983,1986,1984,1985,null,null,false,1,null,null,false),
('MAZ B01','Medium','Mazda','MX-6',null,1983,1986,1984,1985,null,null,false,1,null,null,false),
('MAZ B01','Medium','Mazda','Capella',null,1983,1986,1984,1985,null,null,false,1,null,null,false),
('MAZ B02','Medium','Ford','Telstar',null,1988,1991,1989,1991,null,null,false,1,null,null,false),
('MAZ B02','Medium','Mazda','626',null,1988,1991,1989,1991,null,null,false,1,null,null,false),
('MAZ B02','Medium','Mazda','MX-6',null,1988,1991,1989,1991,null,null,false,1,null,null,false),
('MAZ B02','Medium','Mazda','Capella',null,1988,1991,1989,1991,null,null,false,1,null,null,false),
('MAZ B03','Medium','Ford','Telstar',null,1992,1997,1992,1997,null,null,false,1,null,null,false),
('MAZ B03','Medium','Mazda','626',null,1992,1997,1992,1997,null,null,false,1,null,null,false),
('MAZ B03','Medium','Mazda','MX-6',null,1992,1997,1992,1997,null,null,false,1,null,null,false),
('MAZ B03','Medium','Mazda','Capella',null,1992,1997,1992,1996,null,null,false,1,null,null,false),
('MAZ B03','Medium','Mazda','Cronos',null,1992,1997,1992,1997,null,null,false,1,null,null,false),
('MAZ B04','Medium','Mazda','626',null,1998,2002,1998,2002,null,null,false,1,4,1,false),
('MAZ D01','Large','Mazda','929',null,1982,1990,1983,1989,null,null,false,1,null,null,false),
('MAZ D01','Large','Mazda','Luce',null,1982,1990,1983,1989,null,null,false,1,null,null,false),
('MAZ F01','Light','Ford','Festiva',null,1987,1990,1987,1989,null,'{WA}',false,1,null,null,false),
('MAZ F01','Light','Mazda','121',null,1987,1990,1987,1989,null,null,false,1,null,null,false),
('MAZ F02','Light','Mazda','121',null,1994,1996,1995,1996,null,null,false,1,null,null,false),
('MAZ F03','Light','Mazda','121',null,1997,2002,1997,2002,null,null,false,1,4,1,false),
('MAZ F03','Light','Mazda','Demio',null,1997,2002,1997,2002,null,null,false,1,4,1,false),
('MAZ K01','Commercial - Ute','Ford','Courier',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K01','Commercial - Ute','Mazda','B-Series',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K01','Commercial - Ute','Mazda','Bravo',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K01','Commercial - Ute','Mazda','Bounty',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K01','Commercial - Ute','Mazda','B2500',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K01','Commercial - Ute','Mazda','B2600',null,1998,2002,1999,2002,null,null,false,2,1,3,false),
('MAZ K02','Commercial - Ute','Ford','Courier',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ K02','Commercial - Ute','Mazda','B-Series',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ K02','Commercial - Ute','Mazda','Bravo',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ K02','Commercial - Ute','Mazda','Bounty',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ K02','Commercial - Ute','Mazda','B2500',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ K02','Commercial - Ute','Mazda','B2600',null,2003,2006,2003,2006,null,null,false,2,2,3,false),
('MAZ M01','SUV - Medium','Ford','Escape',null,2001,2006,2001,2006,null,null,false,2,2,2,false),
('MAZ M01','SUV - Medium','Mazda','Tribute',null,2001,2006,2001,2006,null,null,false,2,2,2,false),
('MAZ M02','SUV - Medium','Ford','Escape',null,2006,2012,2006,2012,null,null,false,2,null,3,false),
('MAZ M02','SUV - Medium','Mazda','Tribute',null,2006,2012,2006,2008,null,null,false,2,null,3,false),
('MAZ N01','Light','Mazda','Mazda2',null,2002,2007,2002,2007,null,'{DY}',false,1,4,2,false),
('MAZ N01','Light','Mazda','2',null,2002,2007,2002,2007,null,'{DY}',false,1,4,2,false),
('MAZ N01','Light','Mazda','Demio',null,2002,2007,2002,2007,null,'{DY}',false,1,4,2,false),
('MAZ N02','Light','Mazda','Mazda2',null,2007,2014,2007,2013,null,'{DE}',false,2,4,4,false),
('MAZ N02','Light','Mazda','2',null,2007,2014,2007,2013,null,'{DE}',false,2,4,4,false),
('MAZ N02','Light','Mazda','Demio',null,2007,2014,2007,2013,null,'{DE}',false,2,4,4,false),
('MAZ O01','Medium','Mazda','Mazda6',null,2002,2007,2002,2007,null,'{GG,GY}',false,2,4,3,false),
('MAZ O01','Medium','Mazda','6',null,2002,2007,2002,2007,null,'{GG,GY}',false,2,4,3,false),
('MAZ O01','Medium','Mazda','Atenza',null,2002,2007,2002,2007,null,'{GG,GY}',false,2,4,3,false),
('MAZ O02','Medium','Mazda','Mazda6',null,2008,2011,2008,2011,null,'{GH}',false,3,4,3,false),
('MAZ O02','Medium','Mazda','6',null,2008,2011,2008,2011,null,'{GH}',false,3,4,3,false),
('MAZ O02','Medium','Mazda','Atenza',null,2008,2011,2008,2011,null,'{GH}',false,3,4,3,false),
('MAZ Q01','Small','Mazda','Mazda3',null,2003,2009,2003,2009,null,'{BK}',false,3,4,3,false),
('MAZ Q01','Small','Mazda','3',null,2003,2009,2003,2009,null,'{BK}',false,3,4,3,false),
('MAZ Q01','Small','Mazda','Axela',null,2003,2009,2003,2009,null,'{BK}',false,3,4,3,false),
('MAZ Q02','Small','Mazda','Mazda3',null,2009,2013,2009,2013,null,'{BL}',false,3,4,3,false),
('MAZ Q02','Small','Mazda','3',null,2009,2013,2009,2013,null,'{BL}',false,3,4,3,false),
('MAZ Q02','Small','Mazda','Axela',null,2009,2013,2009,2013,null,'{BL}',false,3,4,3,false),
('MAZ Q03','Small','Mazda','Mazda3',null,2013,2019,2013,2018,null,'{BM,BN}',false,4,5,2,false),
('MAZ Q03','Small','Mazda','3',null,2013,2019,2013,2018,null,'{BM,BN}',false,4,5,2,false),
('MAZ Q03','Small','Mazda','Axela',null,2013,2019,2013,2018,null,'{BM,BN}',false,4,5,2,false),
('MAZ R01','Commercial - Ute','Ford','Ranger',null,2006,2011,2006,2011,null,'{PJ,PK}',false,3,1,1,false),
('MAZ R01','Commercial - Ute','Mazda','BT-50',null,2006,2011,2006,2011,null,'{UN}',false,3,1,1,false),
('MAZ R02','Commercial - Ute','Ford','Ranger',null,2011,2015,2011,2014,null,'{PX}',false,5,1,3,false),
('MAZ R02','Commercial - Ute','Mazda','BT-50',null,2011,2015,2011,2015,null,'{UP,UR}',false,5,1,3,false),
('MAZ S01','SUV - Medium','Mazda','CX-7',null,2006,2012,2006,2012,null,null,false,4,4,3,false),
('MAZ T01','SUV - Large','Mazda','CX-9',null,2007,2015,2007,2015,null,null,false,4,null,2,false),
('MAZ U01','SUV - Medium','Mazda','CX-5',null,2012,2017,2012,2016,null,null,false,4,4,4,false),
('MER A02','Large','Mercedes-Benz','E-Class','W124',1986,1994,1987,1993,null,'{W124}',false,1,null,null,false),
('MER A03','Large','Mercedes-Benz','E-Class','W210',1996,2002,1997,2002,null,'{W210}',false,3,3,2,false),
('MER A04','Large','Mercedes-Benz','E-Class','W211',2002,2009,2002,2009,null,'{W211}',false,5,null,2,false),
('MER A05','Large','Mercedes-Benz','E-Class','W212/C207/A207',2009,2016,2009,2015,null,'{W212,C207,A207}',false,5,null,3,true),
('MER D02','Medium','Mercedes-Benz','C-Class','W202',1994,2000,1994,2000,null,'{W202}',false,2,5,2,false),
('MER D03','Medium','Mercedes-Benz','C-Class','W203',2000,2010,2000,2010,null,'{W203}',false,2,4,2,false),
('MER D04','Medium','Mercedes-Benz','C-Class','W204/C204',2007,2015,2007,2015,null,'{W204,C204}',false,4,4,3,false),
('MER D05','Medium','Mercedes-Benz','C-Class','W205/S205/C205/A205',2014,2019,2014,2019,null,'{W205,S205,C205,A205}',false,5,null,4,true),
('MER E02','Medium','Mercedes-Benz','CLK','C209',2003,2009,2004,2009,null,'{C209}',false,5,null,3,true),
('MER E02','Medium','Mercedes-Benz','CLK-Class','C209',2003,2009,2004,2009,null,'{C209}',false,5,null,3,true),
('MER H03','Small','Mercedes-Benz','A-Class','W176',2012,2018,2013,2017,null,'{W176}',false,5,null,5,true),
('MER I01','SUV - Large','Mercedes-Benz','ML','W163',1998,2005,1998,2005,null,'{W163}',false,5,null,3,true),
('MER I01','SUV - Large','Mercedes-Benz','ML-Class','W163',1998,2005,1998,2005,null,'{W163}',false,5,null,3,true),
('MER I02','SUV - Large','Mercedes-Benz','ML','W164/X164',2005,2011,2005,2011,null,'{W164,X164}',false,5,null,4,true),
('MER I02','SUV - Large','Mercedes-Benz','ML-Class','W164/X164',2005,2011,2005,2011,null,'{W164,X164}',false,5,null,4,true),
('MER I02','SUV - Large','Mercedes-Benz','GL','W164/X164',2005,2011,2005,2011,null,'{W164,X164}',false,5,null,4,true),
('MER I02','SUV - Large','Mercedes-Benz','GL-Class','W164/X164',2005,2011,2005,2011,null,'{W164,X164}',false,5,null,4,true),
('MER I03','SUV - Large','Mercedes-Benz','ML','W166/X166/C292',2012,2019,2012,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','ML-Class','W166/X166/C292',2012,2019,2012,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GL','W166/X166/C292',2012,2019,2012,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GL-Class','W166/X166/C292',2012,2019,2012,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GLE','W166/X166/C292',2012,2019,2013,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GLE-Class','W166/X166/C292',2012,2019,2013,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GLS','W166/X166/C292',2012,2019,2013,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER I03','SUV - Large','Mercedes-Benz','GLS-Class','W166/X166/C292',2012,2019,2013,2018,null,'{W166,X166,C292}',false,5,null,5,true),
('MER J01','Commercial - Van','Mercedes-Benz','Sprinter',null,1998,2006,1998,2006,null,null,false,4,null,4,false),
('MER J02','Commercial - Van','Mercedes-Benz','Sprinter',null,2006,2018,2006,2017,null,null,false,4,null,1,false),
('MER L02','Commercial - Van','Mercedes-Benz','Vito',null,2004,2015,2005,2014,null,null,false,5,null,2,false),
('MER L02','Commercial - Van','Mercedes-Benz','Viano',null,2004,2015,2005,2014,null,null,false,5,null,2,false),
('MER L02','Commercial - Van','Mercedes-Benz','Valente',null,2004,2015,2005,2014,null,null,false,5,null,2,false),
('MER O02','Small','Mercedes-Benz','B-Class','W246',2012,2018,2013,2018,null,'{W246}',false,5,null,5,false),
('MIT A01','Medium','Mitsubishi','Sigma',null,1982,1984,1983,1984,null,null,false,1,null,null,false),
('MIT A01','Medium','Mitsubishi','Galant',null,1982,1984,1983,1983,null,null,false,1,null,null,false),
('MIT A01','Medium','Mitsubishi','Sapporo',null,1982,1984,1983,1983,null,null,false,1,null,null,false),
('MIT A01','Medium','Mitsubishi','Lambda',null,1982,1984,1983,1983,null,null,false,1,null,null,false),
('MIT B02','People Mover','Mitsubishi','Starwagon',null,1987,1993,1988,1992,null,null,false,1,null,null,false),
('MIT B02','People Mover','Mitsubishi','Delica',null,1987,1993,1988,1992,null,null,false,1,null,null,false),
('MIT B02','People Mover','Mitsubishi','Delica Starwagon',null,1987,1993,1988,1992,null,null,false,1,null,null,false),
('MIT D01','Light','Mitsubishi','Mirage',null,1982,1988,1983,1988,null,null,false,1,null,null,false),
('MIT D01','Light','Mitsubishi','Colt',null,1982,1988,1983,1987,null,null,false,1,null,null,false),
('MIT D02','Light','Mitsubishi','Colt',null,2004,2011,2004,2011,null,null,false,1,5,1,false),
('MIT F01','SUV - Medium','Mitsubishi','Pajero',null,1982,1990,1982,1989,null,null,false,1,null,null,false),
('MIT F02','SUV - Medium','Mitsubishi','Pajero',null,1992,1999,1993,1999,null,null,false,1,null,null,false),
('MIT F04','SUV - Large','Mitsubishi','Pajero',null,2000,2006,2000,2006,null,null,false,4,1,4,false),
('MIT F05','SUV - Large','Mitsubishi','Pajero',null,2007,2019,2007,2019,null,null,false,5,1,5,false),
('MIT H01','Large','Mitsubishi','Magna',null,1985,1990,1985,1990,null,null,false,1,null,null,false),
('MIT H01','Large','Mitsubishi','Sigma',null,1985,1990,1985,1989,null,null,false,1,null,null,false),
('MIT H01','Large','Mitsubishi','V3000',null,1985,1990,1986,1990,null,null,false,1,null,null,false),
('MIT H02','Large','Mitsubishi','Magna',null,1991,1996,1991,1996,null,null,false,1,null,null,false),
('MIT H02','Large','Mitsubishi','Verada',null,1991,1996,1991,1996,null,null,false,1,null,null,false),
('MIT H02','Large','Mitsubishi','V3000',null,1991,1996,1991,1995,null,null,false,1,null,null,false),
('MIT H02','Large','Mitsubishi','Diamante',null,1991,1996,1991,1996,null,null,false,1,null,null,false),
('MIT H03','Large','Mitsubishi','Magna',null,1996,2003,1996,2003,null,null,false,1,1,1,false),
('MIT H03','Large','Mitsubishi','Verada',null,1996,2003,1996,2003,null,null,false,1,1,1,false),
('MIT H03','Large','Mitsubishi','Diamante',null,1996,2003,1996,2002,null,null,false,1,1,1,false),
('MIT H04','Large','Mitsubishi','Magna',null,2003,2005,2003,2005,null,null,false,1,1,1,false),
('MIT H04','Large','Mitsubishi','Verada',null,2003,2005,2003,2005,null,null,false,1,1,1,false),
('MIT I01','Small','Mitsubishi','Lancer',null,1989,1990,1990,1990,null,null,false,1,null,null,false),
('MIT I01','Small','Mitsubishi','Mirage',null,1989,1990,1989,1990,null,null,false,1,null,null,false),
('MIT I02','Small','Mitsubishi','Lancer',null,1991,1992,1991,1992,null,null,false,1,null,null,false),
('MIT I02','Small','Mitsubishi','Mirage',null,1991,1992,1991,1992,null,null,false,1,null,null,false),
('MIT I03','Small','Mitsubishi','Lancer',null,1993,1995,1993,1995,null,null,false,1,null,null,false),
('MIT I03','Small','Mitsubishi','Mirage',null,1993,1995,1993,1995,null,null,false,1,null,null,false),
('MIT I04','Small','Mitsubishi','Lancer',null,1996,2003,1996,2003,null,'{CE}',false,1,3,2,false),
('MIT I04','Small','Mitsubishi','Mirage',null,1996,2003,1996,2003,null,'{CE}',false,1,3,2,false),
('MIT I05','Small','Mitsubishi','Lancer',null,2002,2003,2002,2003,null,'{CG}',false,1,3,null,false),
('MIT I05','Small','Mitsubishi','Cedia',null,2002,2003,2002,2003,null,'{CG}',false,1,3,null,false),
('MIT I06','Small','Mitsubishi','Lancer',null,2003,2007,2003,2007,null,'{CH}',false,1,4,2,false),
('MIT I07','Small','Mitsubishi','Lancer',null,2007,2017,2007,2017,null,'{CJ,CF}',false,3,4,3,false),
('MIT J01','Medium','Mitsubishi','Galant',null,1989,1993,1990,1992,null,null,false,1,null,null,false),
('MIT L01','Commercial - Van','Mitsubishi','Express',null,1994,2013,1995,2013,null,null,false,1,1,1,false),
('MIT M01','SUV - Medium','Mitsubishi','Challenger',null,1998,2006,1998,2006,null,null,false,2,null,1,false),
('MIT N01','SUV - Medium','Mitsubishi','Outlander',null,2003,2006,2003,2006,null,'{ZE,ZF}',false,2,5,2,false),
('MIT N02','SUV - Medium','Mitsubishi','Outlander',null,2006,2012,2006,2012,null,'{ZG,ZH}',false,5,3,4,true),
('MIT N02','SUV - Medium','Peugeot','4007',null,2006,2012,2006,2012,null,null,false,5,3,4,true),
('MIT N03','SUV - Medium','Mitsubishi','Outlander',null,2012,2019,2012,2019,null,'{ZJ,ZK,ZL}',false,4,5,4,false),
('MIT P01','Large','Mitsubishi','380',null,2005,2008,2005,2008,null,null,false,3,1,1,false),
('MIT Q01','Commercial - Ute','Mitsubishi','Triton',null,1996,2006,1997,2006,null,'{MK}',false,1,1,2,false),
('MIT Q02','Commercial - Ute','Mitsubishi','Triton',null,2006,2015,2006,2014,null,'{ML,MN}',false,3,1,2,false),
('MIT R01','SUV - Small','Mitsubishi','ASX',null,2010,2016,2010,2016,null,null,false,3,5,4,false),
('NIS E01','Medium','Nissan','Bluebird',null,1982,1986,1983,1986,null,null,false,1,null,null,false),
('NIS E02','Medium','Nissan','Bluebird',null,1993,1997,1993,1997,null,null,false,1,null,null,false),
('NIS F02','SUV - Large','Nissan','Patrol',null,1988,1997,1989,1997,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{GQ,Y60}',false,3,null,null,false),
('NIS F02','SUV - Large','Nissan','Safari',null,1988,1997,1989,1997,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{GQ,Y60}',false,3,null,null,false),
('NIS F02','SUV - Large','Ford','Maverick',null,1988,1997,1988,1997,null,null,false,3,null,null,false),
('NIS F03','SUV - Large','Nissan','Patrol',null,1998,2016,1998,2012,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{GU,Y61}',false,4,1,4,false),
('NIS F03','SUV - Large','Nissan','Safari',null,1998,2016,1998,2015,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}','{GU,Y61}',false,4,1,4,false),
('NIS G01','Medium','Nissan','Skyline',null,1983,1988,1984,1987,null,null,false,1,null,null,false),
('NIS L01','Small','Holden','Astra',null,1984,1986,1984,1985,null,null,false,1,null,null,false),
('NIS L01','Small','Nissan','Pulsar',null,1984,1986,1985,1985,null,null,false,1,null,null,false),
('NIS L01','Small','Nissan','Langley',null,1984,1986,1985,1985,null,null,false,1,null,null,false),
('NIS L02','Small','Holden','Astra',null,1988,1990,1989,1989,null,null,false,1,null,null,false),
('NIS L02','Small','Nissan','Pulsar',null,1988,1990,1989,1989,null,null,false,1,null,null,false),
('NIS L02','Small','Nissan','Sentra',null,1988,1990,1989,1989,null,null,false,1,null,null,false),
('NIS L02','Small','Nissan','Vector',null,1988,1990,1989,1989,null,null,false,1,null,null,false),
('NIS L03','Small','Nissan','Pulsar',null,1992,1995,1993,1995,null,null,false,1,null,null,false),
('NIS L03','Small','Nissan','Sentra',null,1992,1995,1993,1995,null,null,false,1,null,null,false),
('NIS L03','Small','Nissan','Vector',null,1992,1995,1993,1995,null,null,false,1,null,null,false),
('NIS L04','Small','Nissan','Pulsar',null,1996,1999,1996,1999,null,null,false,1,null,null,false),
('NIS L04','Small','Nissan','Sentra',null,1996,1999,1996,1998,null,null,false,1,null,null,false),
('NIS L04','Small','Nissan','Vector',null,1996,1999,1996,1998,null,null,false,1,null,null,false),
('NIS L05','Small','Nissan','Pulsar',null,2000,2005,2000,2005,null,'{N16}',false,1,4,1,false),
('NIS L05','Small','Nissan','Bluebird Sylphy',null,2000,2005,2001,2004,null,'{N16}',false,1,4,1,false),
('NIS L05','Small','Nissan','Sylphy',null,2000,2005,2001,2004,null,'{N16}',false,1,4,1,false),
('NIS L07','Small','Nissan','Pulsar','B17 sedan',2012,2017,2012,2017,'{sedan}','{B17}',false,3,null,2,false)
) v(code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick);
insert into public.safety_ratings (edition, code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick)
select 2021, v.code, v.grp, v.make, v.model, v.series, v.sold_from, v.sold_to, v.first_year, v.last_year, v.kinds::text[], v.codes::text[], v.must, v.driver, v.others, v.avoid, v.pick
from (values
('NIS M01','Medium','Nissan','Pintara',null,1986,1988,1986,1988,null,null,false,1,null,null,false),
('NIS M02','Medium','Nissan','Pintara',null,1989,1992,1989,1992,null,null,false,1,null,null,false),
('NIS M02','Medium','Ford','Corsair',null,1989,1992,1989,1992,null,null,false,1,null,null,false),
('NIS N01','Commercial - Ute','Nissan','Navara',null,1986,1991,1987,1991,null,null,false,1,null,null,false),
('NIS N02','Commercial - Ute','Nissan','Navara',null,1992,1996,1992,1996,null,null,false,1,null,null,false),
('NIS N03','Commercial - Ute','Nissan','Navara',null,1997,2005,1997,2005,null,'{D22}',false,3,1,1,false),
('NIS N04','Commercial - Ute','Nissan','Navara',null,2005,2015,2005,2014,null,'{D40}',false,4,1,2,false),
('NIS P02','Large','Nissan','Maxima',null,1995,1999,1996,1999,null,null,false,1,null,null,false),
('NIS P02','Large','Nissan','Cefiro',null,1995,1999,1996,1998,null,null,false,1,null,null,false),
('NIS P03','Large','Nissan','Maxima',null,2000,2002,2000,2002,null,null,false,2,null,1,false),
('NIS P05','Large','Nissan','Maxima',null,2006,2009,2006,2008,null,'{J31}',false,2,3,1,false),
('NIS Q02','SUV - Medium','Nissan','Pathfinder',null,1995,2005,1996,2005,null,null,false,3,1,2,false),
('NIS Q02','SUV - Medium','Nissan','Terrano',null,1995,2005,1996,2005,null,null,false,3,1,2,false),
('NIS Q03','SUV - Large','Nissan','Pathfinder',null,2005,2013,2005,2013,null,'{R51}',false,5,null,4,false),
('NIS Q04','SUV - Large','Nissan','Pathfinder',null,2013,2019,2013,2019,null,'{R52}',false,5,null,2,false),
('NIS U01','Small','Nissan','200SX',null,1994,2002,1994,2002,null,null,false,1,null,5,false),
('NIS U01','Small','Nissan','Silvia',null,1994,2002,1995,2002,null,null,false,1,null,5,false),
('NIS X01','SUV - Medium','Nissan','X-Trail',null,2001,2007,2001,2007,null,'{T30}',false,2,3,4,false),
('NIS X02','SUV - Medium','Nissan','X-Trail',null,2007,2014,2007,2013,null,'{T31}',false,3,3,5,false),
('NIS Z02','SUV - Medium','Nissan','Murano',null,2009,2015,2010,2015,null,'{Z51}',false,5,null,4,true),
('NISAA01','Small','Nissan','Tiida',null,2006,2013,2006,2013,null,null,false,1,5,1,false),
('NISAB01','SUV - Small','Nissan','Dualis',null,2007,2013,2007,2013,null,null,false,4,3,4,false),
('NISAC02','Light','Nissan','Micra',null,2011,2016,2011,2016,null,'{K13}',false,1,5,4,false),
('PEU E01','Small','Peugeot','306',null,1994,2001,1994,2001,null,null,false,2,4,5,false),
('PEU G01','Light','Peugeot','206',null,1999,2007,1999,2007,null,null,false,1,5,2,false),
('PEU H01','Small','Peugeot','307',null,2001,2009,2001,2009,null,null,false,4,4,4,false),
('PEU L01','Small','Peugeot','308',null,2008,2013,2008,2013,null,null,false,3,5,4,false),
('SAA A02','Medium','Saab','900',null,1994,2002,1995,2002,null,null,false,2,4,4,false),
('SAA A02','Medium','Saab','9-3',null,1994,2002,1994,2001,null,null,false,2,4,4,false),
('SUB B01','Small','Subaru','Leone',null,1982,1993,1983,1993,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,1,null,null,false),
('SUB B01','Small','Subaru','1800',null,1982,1993,1983,1993,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,1,null,null,false),
('SUB B01','Small','Subaru','Omega',null,1982,1993,1983,1993,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,1,null,null,false),
('SUB E01','Medium','Subaru','Liberty',null,1989,1993,1989,1993,null,null,false,1,null,null,false),
('SUB E01','Medium','Subaru','Legacy',null,1989,1993,1989,1993,null,null,false,1,null,null,false),
('SUB E02','Medium','Subaru','Liberty',null,1994,1998,1994,1998,null,null,false,1,null,null,false),
('SUB E02','Medium','Subaru','Legacy',null,1994,1998,1994,1998,null,null,false,1,null,null,false),
('SUB E02','Medium','Subaru','Outback',null,1994,1998,1994,1998,null,null,false,1,null,null,false),
('SUB E03','Medium','Subaru','Liberty',null,1999,2003,1999,2003,null,null,false,2,2,2,false),
('SUB E03','Medium','Subaru','Legacy',null,1999,2003,1999,2003,null,null,false,2,2,2,false),
('SUB E03','Medium','Subaru','Outback',null,1999,2003,1999,2003,null,null,false,2,2,2,false),
('SUB E04','Medium','Subaru','Liberty',null,2003,2009,2003,2009,null,null,false,3,3,3,false),
('SUB E04','Medium','Subaru','Legacy',null,2003,2009,2003,2009,null,null,false,3,3,3,false),
('SUB E04','Medium','Subaru','Outback',null,2003,2009,2003,2009,null,null,false,3,3,3,false),
('SUB E05','Medium','Subaru','Liberty',null,2009,2014,2009,2013,null,null,false,5,null,3,true),
('SUB E05','Medium','Subaru','Legacy',null,2009,2014,2009,2013,null,null,false,5,null,3,true),
('SUB E05','Medium','Subaru','Outback',null,2009,2014,2009,2013,null,null,false,5,null,3,true),
('SUB E05','Medium','Subaru','Exiga',null,2009,2014,2009,2013,null,null,false,5,null,3,true),
('SUB G01','Small','Subaru','Impreza',null,1993,2000,1993,2000,null,null,false,1,2,3,false),
('SUB G02','Small','Subaru','Impreza',null,2001,2007,2001,2007,null,null,false,3,3,3,false),
('SUB G03','Small','Subaru','Impreza',null,2007,2011,2007,2011,null,null,false,4,4,4,false),
('SUB G04','Small','Subaru','Impreza',null,2012,2016,2012,2015,null,null,false,5,5,4,true),
('SUB G04','Small','Subaru','XV',null,2012,2016,2012,2016,null,null,false,5,5,4,true),
('SUB H01','SUV - Medium','Subaru','Forester',null,1997,2002,1997,2002,null,null,false,2,3,3,false),
('SUB H02','SUV - Medium','Subaru','Forester',null,2002,2008,2002,2008,null,null,false,3,2,4,false),
('SUB H03','SUV - Medium','Subaru','Forester',null,2008,2012,2008,2012,null,null,false,4,4,5,false),
('SUB H04','SUV - Medium','Subaru','Forester',null,2012,2018,2012,2017,null,null,false,5,null,5,true),
('SUB I01','SUV - Medium','Subaru','Tribeca',null,2006,2014,2006,2014,null,null,false,5,null,5,false),
('SUB J01','Small','Subaru','BRZ',null,2012,2019,2012,2019,null,null,false,3,5,5,false),
('SUB J01','Small','Toyota','86',null,2012,2019,2012,2019,null,null,false,3,5,5,false),
('SUB J01','Small','Toyota','GT86',null,2012,2019,2012,2019,null,null,false,3,5,5,false),
('SUZ A03','Light','Holden','Barina',null,1989,1999,1990,1993,null,null,false,1,null,null,false),
('SUZ A03','Light','Suzuki','Swift',null,1989,1999,1990,1999,null,null,false,1,null,null,false),
('SUZ A03','Light','Suzuki','Cultus',null,1989,1999,1990,1998,null,null,false,1,null,null,false),
('SUZ D01','SUV - Small','Holden','Drover',null,1982,1999,1982,1999,null,null,false,1,null,null,false),
('SUZ D01','SUV - Small','Suzuki','Sierra',null,1982,1999,1982,1999,null,null,false,1,null,null,false),
('SUZ D01','SUV - Small','Suzuki','Samurai',null,1982,1999,1982,1999,null,null,false,1,null,null,false),
('SUZ D01','SUV - Small','Suzuki','SJ410',null,1982,1999,1982,1999,null,null,false,1,null,null,false),
('SUZ D01','SUV - Small','Suzuki','SJ413',null,1982,1999,1982,1999,null,null,false,1,null,null,false),
('SUZ G01','SUV - Small','Suzuki','Vitara',null,1988,1998,1988,1998,null,null,false,1,null,null,false),
('SUZ G01','SUV - Small','Suzuki','Escudo',null,1988,1998,1988,1997,null,null,false,1,null,null,false),
('SUZ H01','Small','Suzuki','Baleno',null,1995,2002,1995,2002,null,null,false,1,5,2,false),
('SUZ H01','Small','Suzuki','Cultus Crescent',null,1995,2002,1995,2002,null,null,false,1,5,2,false),
('SUZ J01','SUV - Medium','Suzuki','Grand Vitara',null,1998,2005,1998,2005,null,null,false,1,2,1,false),
('SUZ J02','SUV - Medium','Suzuki','Grand Vitara',null,2005,2008,2005,2008,null,null,false,2,null,4,false),
('SUZ J02','SUV - Medium','Suzuki','Escudo',null,2005,2008,2006,2007,null,null,false,2,null,4,false),
('SUZ J03','SUV - Medium','Suzuki','Grand Vitara',null,2008,2018,2008,2018,null,null,false,4,null,5,false),
('SUZ L01','Small','Suzuki','Liana',null,2001,2007,2001,2007,null,null,false,2,5,2,false),
('SUZ M01','Light','Suzuki','Swift',null,2005,2010,2005,2010,null,null,false,1,5,4,false),
('SUZ M02','Light','Suzuki','Swift',null,2011,2017,2011,2016,null,null,false,1,5,5,false),
('SUZ O01','SUV - Small','Suzuki','SX4',null,2007,2014,2007,2014,null,null,false,1,4,3,false),
('TOY A01','Small','Toyota','Corolla',null,1982,1984,1983,1983,null,null,false,1,null,null,false),
('TOY A02','Small','Toyota','Corolla',null,1986,1988,1987,1988,null,null,false,1,null,null,false),
('TOY A03','Small','Toyota','Corolla',null,1989,1994,1989,1994,null,null,false,1,null,null,false),
('TOY A03','Small','Holden','Nova',null,1989,1994,1989,1994,null,null,false,1,null,null,false),
('TOY A04','Small','Toyota','Corolla',null,1994,1999,1994,1999,null,null,false,1,null,null,false),
('TOY A04','Small','Holden','Nova',null,1994,1999,1994,1999,null,null,false,1,null,null,false),
('TOY A05','Small','Toyota','Corolla',null,1998,2001,1998,2001,null,null,false,1,3,1,false),
('TOY A05','Small','Toyota','Allex',null,1998,2001,1999,2000,null,null,false,1,3,1,false),
('TOY A06','Small','Toyota','Corolla',null,2001,2007,2001,2007,null,null,false,2,3,2,false),
('TOY A07','Small','Toyota','Corolla',null,2007,2013,2007,2013,null,null,false,2,3,3,false),
('TOY A08','Small','Toyota','Corolla',null,2012,2019,2012,2018,'{sedan}',null,false,3,4,2,false),
('TOY A08','Small','Toyota','Corolla',null,2012,2019,2012,2017,'{hatch,wagon}',null,false,3,4,2,false),
('TOY C03','Medium','Toyota','Celica',null,1990,1993,1991,1993,null,null,false,1,null,null,false),
('TOY C04','Medium','Toyota','Celica',null,1994,1999,1994,1998,null,null,false,1,null,null,false),
('TOY D03','Large','Toyota','Cressida',null,1989,1993,1990,1993,null,null,false,2,null,null,false),
('TOY D03','Large','Toyota','Mark II',null,1989,1993,1990,1992,null,null,false,2,null,null,false),
('TOY E01','Commercial - Ute','Toyota','HiLux',null,1982,1985,1983,1985,null,null,false,1,null,null,false),
('TOY E01','Commercial - Ute','Toyota','4Runner',null,1982,1985,1982,1985,null,null,false,1,null,null,false),
('TOY E02','Commercial - Ute','Toyota','HiLux',null,1986,1988,1986,1988,null,null,false,1,null,null,false),
('TOY E02','Commercial - Ute','Toyota','4Runner',null,1986,1988,1986,1988,null,null,false,1,null,null,false),
('TOY E03','Commercial - Ute','Toyota','HiLux',null,1989,1997,1989,1997,null,null,false,1,null,null,false),
('TOY E03','Commercial - Ute','Toyota','4Runner',null,1989,1997,1989,1997,null,null,false,1,null,null,false),
('TOY E04','Commercial - Ute','Toyota','HiLux',null,1998,2002,1998,2002,null,null,false,2,1,1,false),
('TOY E05','Commercial - Ute','Toyota','HiLux',null,2003,2004,2003,2004,null,null,false,2,1,1,false),
('TOY E06','Commercial - Ute','Toyota','HiLux',null,2005,2015,2005,2014,null,null,false,3,1,2,false),
('TOY F01','Commercial - Van','Toyota','HiAce',null,1982,1986,1983,1986,null,null,false,1,null,null,false),
('TOY F01','Commercial - Van','Toyota','LiteAce',null,1982,1986,1983,1986,null,null,false,1,null,null,false),
('TOY F02','Commercial - Van','Toyota','HiAce',null,1987,1989,1987,1989,null,null,false,1,null,null,false),
('TOY F02','Commercial - Van','Toyota','LiteAce',null,1987,1989,1987,1989,null,null,false,1,null,null,false),
('TOY F03','Commercial - Van','Toyota','HiAce',null,1990,1995,1990,1995,null,null,false,1,null,null,false),
('TOY F03','Commercial - Van','Toyota','LiteAce',null,1990,1995,1990,1995,null,null,false,1,null,null,false),
('TOY F04','Commercial - Van','Toyota','HiAce',null,1996,2004,1996,2004,null,null,false,1,1,1,false),
('TOY F04','Commercial - Van','Toyota','LiteAce',null,1996,2004,1996,2004,null,null,false,1,1,1,false),
('TOY F05','Commercial - Van','Toyota','HiAce',null,2005,2019,2005,2018,null,null,false,3,1,1,false),
('TOY G01','Medium','Toyota','Corona',null,1982,1988,1983,1988,null,null,false,1,null,null,false),
('TOY H01','SUV - Large','Toyota','LandCruiser',null,1982,1989,1983,1989,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,1,null,null,false),
('TOY H02','SUV - Large','Toyota','LandCruiser',null,1990,1997,1990,1997,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,1,null,null,false),
('TOY H03','SUV - Large','Toyota','LandCruiser',null,1998,2007,1998,2007,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,3,1,4,false),
('TOY H03','SUV - Large','Toyota','LandCruiser 100 Series',null,1998,2007,1998,2007,null,null,false,3,1,4,false),
('TOY H03','SUV - Large','Lexus','LX',null,1998,2007,1998,2007,null,null,false,3,1,4,false),
('TOY H03','SUV - Large','Lexus','LX470',null,1998,2007,1998,2007,null,null,false,3,1,4,false),
('TOY H04','SUV - Large','Toyota','LandCruiser','200 Series',2007,2019,2007,2019,'{sedan,hatch,wagon,suv,coupe,convertible,people-mover}',null,false,3,1,5,false),
('TOY H04','SUV - Large','Toyota','LandCruiser 200 Series',null,2007,2019,2007,2019,null,null,false,3,1,5,false),
('TOY H04','SUV - Large','Lexus','LX',null,2007,2019,2007,2019,null,null,false,3,1,5,false),
('TOY H04','SUV - Large','Lexus','LX570',null,2007,2019,2007,2019,null,null,false,3,1,5,false),
('TOY H04','SUV - Large','Lexus','LX450d',null,2007,2019,2007,2019,null,null,false,3,1,5,false),
('TOY J02','Medium','Holden','Apollo','JK/JL',1988,1992,1988,1992,null,'{JK,JL}',false,1,null,null,false),
('TOY J02','Medium','Toyota','Camry',null,1988,1992,1989,1992,null,null,false,1,null,null,false),
('TOY J02','Medium','Toyota','Vista',null,1988,1992,1989,1991,null,null,false,1,null,null,false),
('TOY J03','Medium','Holden','Apollo','JM/JP',1993,1997,1993,1997,null,'{JM,JP}',false,1,null,null,false),
('TOY J03','Medium','Toyota','Camry',null,1993,1997,1993,1997,null,null,false,1,null,null,false),
('TOY J03','Medium','Toyota','Sceptor',null,1993,1997,1993,1997,null,null,false,1,null,null,false),
('TOY J04','Medium','Toyota','Camry',null,1997,2002,1997,2002,null,null,false,1,1,1,false),
('TOY J05','Medium','Toyota','Camry',null,2002,2006,2002,2006,null,'{ACV36R,MCV36R}',false,2,2,1,false),
('TOY J06','Medium','Toyota','Camry',null,2006,2011,2006,2011,null,'{ACV40R}',false,4,4,1,false),
('TOY J07','Medium','Toyota','Camry',null,2011,2017,2011,2016,null,'{ASV50R,AVV50R}',false,5,4,1,false),
('TOY L01','People Mover','Toyota','Tarago',null,1983,1989,1983,1988,null,null,false,1,null,null,false),
('TOY L03','People Mover','Toyota','Tarago',null,1991,1999,1992,1999,null,null,false,2,null,null,false),
('TOY L03','People Mover','Toyota','Previa',null,1991,1999,1992,1999,null,null,false,2,null,null,false),
('TOY L03','People Mover','Toyota','Estima',null,1991,1999,1992,1999,null,null,false,2,null,null,false),
('TOY L04','People Mover','Toyota','Tarago',null,2000,2006,2000,2006,null,null,false,3,1,3,false),
('TOY L04','People Mover','Toyota','Previa',null,2000,2006,2000,2006,null,null,false,3,1,3,false),
('TOY L04','People Mover','Toyota','Estima',null,2000,2006,2000,2006,null,null,false,3,1,3,false),
('TOY L05','People Mover','Toyota','Tarago',null,2006,2019,2006,2019,null,null,false,3,4,2,false),
('TOY L05','People Mover','Toyota','Previa',null,2006,2019,2006,2019,null,null,false,3,4,2,false),
('TOY L05','People Mover','Toyota','Estima',null,2006,2019,2006,2019,null,null,false,3,4,2,false),
('TOY M02','Small','Toyota','MR2',null,1991,2000,1992,1999,null,null,false,2,3,null,false),
('TOY O01','SUV - Medium','Toyota','RAV4',null,1994,2000,1994,2000,null,null,false,1,2,3,false),
('TOY O02','SUV - Medium','Toyota','RAV4',null,2001,2005,2001,2005,null,null,false,2,1,3,false),
('TOY O03','SUV - Medium','Toyota','RAV4',null,2006,2012,2006,2012,null,null,false,3,3,4,false),
('TOY O04','SUV - Medium','Toyota','RAV4',null,2013,2019,2013,2018,null,null,false,3,5,4,false),
('TOY P01','Light','Toyota','Starlet',null,1996,1999,1996,1999,null,null,false,1,null,null,false),
('TOY Q01','Light','Toyota','Echo',null,1999,2005,1999,2005,null,null,false,1,5,2,false),
('TOY R01','Medium','Toyota','Avalon',null,2000,2005,2000,2005,null,null,false,2,2,1,false),
('TOY T02','Small','Toyota','Prius',null,2003,2009,2004,2009,null,null,false,3,4,1,false),
('TOY T03','Small','Toyota','Prius',null,2009,2016,2009,2015,null,null,false,5,null,null,true),
('TOY U01','People Mover','Toyota','Avensis Verso',null,2001,2010,2001,2010,null,null,false,3,null,4,false),
('TOY U01','People Mover','Toyota','Avensis',null,2001,2010,2001,2010,null,null,false,3,null,4,false),
('TOY V01','SUV - Large','Toyota','LandCruiser Prado',null,1996,2003,1996,2003,null,'{KZJ95R,VZJ95R,RZJ95R}',false,3,1,4,false),
('TOY V01','SUV - Large','Toyota','Prado',null,1996,2003,1996,2003,null,'{KZJ95R,VZJ95R,RZJ95R}',false,3,1,4,false),
('TOY V02','SUV - Large','Toyota','LandCruiser Prado',null,2002,2009,2002,2009,null,'{KZJ120R,KDJ120R,GRJ120R}',false,4,1,4,false),
('TOY V02','SUV - Large','Toyota','Prado',null,2002,2009,2002,2009,null,'{KZJ120R,KDJ120R,GRJ120R}',false,4,1,4,false),
('TOY V03','SUV - Large','Toyota','LandCruiser Prado',null,2009,2019,2009,2019,null,'{KDJ150R,GRJ150R,GDJ150R}',false,5,2,5,false),
('TOY V03','SUV - Large','Toyota','Prado',null,2009,2019,2009,2019,null,'{KDJ150R,GRJ150R,GDJ150R}',false,5,2,5,false),
('TOY W01','SUV - Medium','Toyota','Kluger',null,2003,2007,2003,2007,null,null,false,4,2,2,false),
('TOY W01','SUV - Medium','Toyota','Highlander',null,2003,2007,2003,2007,null,null,false,4,2,2,false),
('TOY W02','SUV - Medium','Toyota','Kluger',null,2007,2013,2007,2013,null,null,false,5,3,4,false),
('TOY W02','SUV - Medium','Toyota','Highlander',null,2007,2013,2007,2013,null,null,false,5,3,4,false),
('TOY W03','SUV - Medium','Toyota','Kluger',null,2013,2019,2013,2019,null,null,false,5,null,4,true),
('TOY W03','SUV - Medium','Toyota','Highlander',null,2013,2019,2013,2019,null,null,false,5,null,4,true),
('TOY X01','Light','Toyota','Yaris',null,2005,2011,2005,2011,null,null,false,2,4,4,false),
('TOY X01','Light','Toyota','Vitz',null,2005,2011,2006,2011,null,null,false,2,4,4,false),
('TOY X02','Light','Toyota','Yaris',null,2011,2019,2011,2019,null,null,false,2,5,3,false),
('TOY X02','Light','Toyota','Vitz',null,2011,2019,2011,2019,null,null,false,2,5,3,false),
('TOY Y01','Medium','Toyota','Aurion',null,2006,2012,2006,2012,null,'{GSV40R}',false,4,3,2,false),
('TOY Y02','Medium','Toyota','Aurion',null,2012,2017,2012,2017,null,'{GSV50R}',false,3,4,2,false),
('VKS A03','Commercial - Van','Volkswagen','Caravelle',null,2004,2015,2005,2014,null,null,false,5,null,3,false),
('VKS A03','Commercial - Van','Volkswagen','Transporter',null,2004,2015,2005,2014,null,null,false,5,null,3,false),
('VKS A03','Commercial - Van','Volkswagen','Multivan',null,2004,2015,2005,2014,null,null,false,5,null,3,false),
('VKS B03','Small','Volkswagen','Golf',null,1999,2004,2000,2004,null,null,false,3,4,3,false),
('VKS B03','Small','Volkswagen','Bora',null,1999,2004,2000,2004,null,null,false,3,4,3,false),
('VKS B04','Small','Volkswagen','Golf',null,2004,2009,2004,2009,null,null,false,4,3,3,false),
('VKS B04','Small','Volkswagen','Jetta',null,2004,2009,2004,2009,null,null,false,4,3,3,false),
('VKS B05','Small','Volkswagen','Golf',null,2010,2013,2010,2013,null,null,false,4,4,5,false),
('VKS B05','Small','Volkswagen','Jetta',null,2010,2013,2010,2012,null,null,false,4,4,5,false),
('VKS D01','Small','Volkswagen','Golf','VII',2013,2019,2013,2019,null,null,false,4,4,2,false),
('VKS E03','Medium','Volkswagen','Passat',null,2006,2015,2007,2014,null,null,false,4,null,2,false),
('VKS F04','Light','Volkswagen','Polo','V',2010,2017,2011,2017,null,null,false,4,5,5,false),
('VKS J01','Commercial - Van','Volkswagen','Caddy',null,2005,2019,2005,2019,null,null,false,3,4,1,false),
('VKS N01','SUV - Small','Volkswagen','Tiguan',null,2008,2016,2008,2015,null,null,false,4,4,4,false),
('VKS O01','Commercial - Ute','Volkswagen','Amarok',null,2011,2019,2011,2019,null,null,false,5,null,2,false),
('VOL A01','Medium','Volvo','200 Series',null,1982,1993,1982,1993,null,null,false,1,null,null,false),
('VOL A01','Medium','Volvo','240',null,1982,1993,1982,1993,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','700 Series',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','900 Series',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','740',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','760',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','940',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL C01','Large','Volvo','960',null,1984,1992,1984,1991,null,null,false,1,null,null,false),
('VOL E01','Large','Volvo','850',null,1992,1999,1992,1999,null,null,false,2,null,null,false),
('VOL E01','Large','Volvo','S70',null,1992,1999,1992,1999,null,null,false,2,null,null,false),
('VOL E01','Large','Volvo','V70',null,1992,1999,1992,1998,null,null,false,2,null,null,false),
('VOL E01','Large','Volvo','C70',null,1992,1999,1992,1999,null,null,false,2,null,null,false),
('VOL F01','Small','Volvo','S40',null,1997,2004,1997,2003,null,null,false,3,null,2,false),
('VOL F01','Small','Volvo','V40',null,1997,2004,1997,2004,null,null,false,3,null,2,false),
('VOL J01','SUV - Large','Volvo','XC90',null,2003,2015,2003,2014,null,null,false,5,null,4,true),
('VOL N01','SUV - Medium','Volvo','XC60',null,2009,2017,2009,2016,null,null,false,5,null,5,true),
(null,null,'Toyota','LandCruiser',null,1950,2100,1950,2100,null,'{70,75,76,78,79,LC70,LC75,LC76,LC78,LC79,VDJ76R,VDJ78R,VDJ79R,HZJ75,HZJ75R,HZJ78R,HZJ79R,FZJ75,FZJ75R,FZJ78R,FZJ79R,TROOPY,TROOPIE,TROOPCARRIER,TROOP}',true,null,null,null,false),
(null,null,'Subaru','Impreza',null,1950,2100,1950,2100,null,'{WRX,STI}',true,null,null,null,false)
) v(code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick);

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. What's on: settings "ratings" (our team's Ratings page)
-- ---------------------------------------------------------------------------------------------------------------------
-- safety: shown and searched by; edition: which one; km_year and prices: what a year's fuel is worked out on (dollars a
-- litre, or a kilowatt hour for "electric"): a yearly cost is only shown for a fuel our team has given a price
insert into public.settings (key, value) values ('ratings', '{"safety": true, "edition": 2021, "km_year": 15000, "prices": {}}'::jsonb) on conflict (key) do nothing;

-- RATING_LIMITS in src/lib/carRatings.ts
create or replace function public.rating_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"spread": 1.3, "engine": 60, "kmLow": 1000, "kmHigh": 60000, "priceHigh": 9.99, "noteMin": 5, "noteMax": 300, "unrated": 20}'::jsonb
$$;
-- RATING_GRADES in src/lib/carRatings.ts: what each price is for
create or replace function public.rating_grades() returns text[] language sql immutable set search_path = public as $$
  select array['91', '95', '98', 'diesel', 'lpg', 'electric']
$$;

create or replace function public.ratings_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('safety', platform_mode() and coalesce((x.v->>'safety')::boolean, true), 'edition', coalesce((x.v->>'edition')::int, 2021),
      'km_year', coalesce((x.v->>'km_year')::int, 15000), 'prices', coalesce(x.v->'prices', '{}'::jsonb))
    from (select coalesce((select value from settings where key = 'ratings'), '{}'::jsonb) v) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Which rating a car's is
-- ---------------------------------------------------------------------------------------------------------------------
-- Every one it could be, oldest first. The words are its variant and title. A series it names settles it, over every year
-- the file gives that one; a model that's only another's when it says so (an "Accord" that's an Accord Euro) needs the
-- word; and one of the models the file doesn't rate (a 70 Series LandCruiser) has none.
create or replace function public.safety_ratings_of(p_make text, p_model text, p_kind text, p_year int, p_words text, p_edition int)
returns setof public.safety_ratings
language sql stable set search_path = public as $$
  with r as (
    select s, exists (select 1 from unnest(s.codes) c where rating_words(p_words) like '% ' || c || ' %') said
      from safety_ratings s
     where s.edition = p_edition and s.make_key = rating_key(p_make) and s.model_key = rating_key(p_model)
       and (s.kinds is null or p_kind is null or p_kind = any (s.kinds)))
  select (r.s).* from r
   where (r.said or not (r.s).must)
     and (r.said or not exists (select 1 from r x where x.said))
     and p_year between case when r.said then (r.s).sold_from else (r.s).first_year end and case when r.said then (r.s).sold_to else (r.s).last_year end
     and coalesce((r.s).overall, (r.s).driver) is not null
   order by (r.s).sold_from, (r.s).id
$$;

-- A listing's: the fewest stars it could have, which the filter goes by, and the most. Null when it isn't rated.
alter table public.lots add column if not exists safety smallint;
alter table public.lots add column if not exists safety_top smallint;
alter table public.lots add column if not exists ratings_off boolean not null default false; -- our team took them off this one
do $$ begin
  alter table public.lots add constraint lots_safety check ((safety is null) = (safety_top is null) and safety between 1 and 5 and safety_top between safety and 5);
exception when duplicate_object then null; end $$;
create index if not exists lots_live_safety on public.lots (safety) where status = 'live';

create or replace function public.lot_safety() returns trigger
language plpgsql security definer set search_path = public as $$
declare st jsonb;
begin
  new.safety := null; new.safety_top := null;
  if new.category = 'cars' and new.year is not null and not new.ratings_off then
    st := ratings_state();
    if (st->>'safety')::boolean then
      select min(coalesce(r.overall, r.driver)), max(coalesce(r.overall, r.driver)) into new.safety, new.safety_top
        from safety_ratings_of(new.make, new.model, new.kind, new.year, concat_ws(' ', new.variant, new.title), (st->>'edition')::int) r;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists zz_lot_safety on public.lots;
create trigger zz_lot_safety before insert or update of category, make, model, variant, title, kind, year, ratings_off, safety, safety_top
  on public.lots for each row execute function public.lot_safety();

-- Every car's worked out again: a new edition, or our team turning them on or off. Only the ones that change are touched.
create or replace function public.ratings_refresh() returns int
language plpgsql security definer set search_path = public as $$
declare n int; st jsonb := ratings_state();
begin
  with x as (
    select l.id, s.low, s.top from lots l
      left join lateral (select min(coalesce(r.overall, r.driver)) low, max(coalesce(r.overall, r.driver)) top
        from safety_ratings_of(l.make, l.model, l.kind, l.year, concat_ws(' ', l.variant, l.title), (st->>'edition')::int) r
       where (st->>'safety')::boolean and not l.ratings_off) s on true
     where l.category = 'cars')
  update lots l set safety = x.low, safety_top = x.top from x where x.id = l.id and (l.safety is distinct from x.low or l.safety_top is distinct from x.top);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Fuel use, from the Green Vehicle Guide once it's connected (server only)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.fuel_figures (
  id text primary key check (char_length(id) between 1 and 60), -- the guide's own number for the variant
  make text not null, model text not null, variant text,
  make_key text generated always as (rating_key(make)) stored,
  model_key text generated always as (rating_key(model)) stored,
  first_year smallint not null, last_year smallint not null, check (first_year <= last_year),
  kind text,                                             -- our kind of car, when the guide's is one of them
  fuel text not null check (fuel in ('petrol', 'diesel', 'hybrid', 'electric', 'lpg')),
  grade text check (grade = any (rating_grades())),      -- what it's filled with, for a year's cost
  trans text check (trans in ('auto', 'manual')),
  drive text check (drive in ('2WD', '4WD', 'AWD')),
  engine_cc int,
  litres numeric(4,1) check (litres between 0.1 and 60),   -- litres every 100 km, the combined test
  kwh numeric(5,1) check (kwh between 0.1 and 200),        -- kilowatt hours every 100 km
  co2 smallint check (co2 between 0 and 1500),             -- grams a kilometre, from the exhaust
  range_km smallint check (range_km between 1 and 3000),   -- on a full charge
  run bigint not null,
  constraint fuel_figures_some check (litres is not null or kwh is not null)
);
create index if not exists fuel_figures_model on public.fuel_figures (make_key, model_key);
alter table public.fuel_figures enable row level security;
revoke all on public.fuel_figures from public, anon, authenticated;
grant all on public.fuel_figures to service_role;

-- The API brings the guide in, a batch at a time under one run's number; the last batch takes away what the guide no longer
-- has, unless it came back with less than half of what's here (a read that went wrong changes nothing it had).
create or replace function public.fuel_load(p_rows jsonb, p_run bigint, p_done boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_in int; v_had int; v_gone int := 0;
begin
  insert into fuel_figures (id, make, model, variant, first_year, last_year, kind, fuel, grade, trans, drive, engine_cc, litres, kwh, co2, range_km, run)
  select r.id, btrim(r.make), btrim(r.model), nullif(btrim(r.variant), ''), r.first_year, r.last_year, r.kind, r.fuel, r.grade, r.trans, r.drive, r.engine_cc, r.litres, r.kwh, r.co2, r.range_km, p_run
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) r(id text, make text, model text, variant text, first_year smallint, last_year smallint, kind text, fuel text, grade text,
      trans text, drive text, engine_cc int, litres numeric, kwh numeric, co2 smallint, range_km smallint)
  on conflict (id) do update set make = excluded.make, model = excluded.model, variant = excluded.variant, first_year = excluded.first_year, last_year = excluded.last_year,
    kind = excluded.kind, fuel = excluded.fuel, grade = excluded.grade, trans = excluded.trans, drive = excluded.drive, engine_cc = excluded.engine_cc,
    litres = excluded.litres, kwh = excluded.kwh, co2 = excluded.co2, range_km = excluded.range_km, run = excluded.run;
  if p_done then
    select count(*) filter (where run = p_run), count(*) filter (where run <> p_run) into v_in, v_had from fuel_figures;
    if v_in * 2 < v_had then raise exception 'fuel_guide_short: % models came, and % we had weren''t among them', v_in, v_had; end if;
    delete from fuel_figures where run <> p_run;
    get diagnostics v_gone = row_count;
    insert into health_marks (key, at, value) values ('fuel_guide', now(), jsonb_build_object('models', v_in, 'gone', v_gone))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  end if;
  return jsonb_build_object('models', (select count(*) from fuel_figures where run = p_run), 'gone', v_gone);
end $$;

-- The guide's variants a car could be: its make, model, year and fuel, then each other thing its listing says (engine size,
-- gearbox, driven wheels, kind, then its variant's name) while some still fit.
create or replace function public.fuel_figures_of(l public.lots) returns setof public.fuel_figures
language plpgsql stable security definer set search_path = public as $$
declare v_ids text[]; v_next text[]; v_cc int; v_words text := rating_words(concat_ws(' ', l.variant, l.title)); lim jsonb := rating_limits();
begin
  if l.category is distinct from 'cars' or l.year is null or l.fuel_group is null then return; end if;
  select array_agg(f.id) into v_ids from fuel_figures f
   where f.make_key = rating_key(l.make) and f.model_key = rating_key(l.model) and l.year between f.first_year and f.last_year and f.fuel = l.fuel_group;
  if v_ids is null then return; end if;
  v_cc := coalesce(l.engine_cc, (substring(l.engine from '([0-9]{1,2}\.[0-9])')::numeric * 1000)::int);
  if v_cc is not null then
    select array_agg(f.id) into v_next from fuel_figures f where f.id = any (v_ids) and abs(f.engine_cc - v_cc) <= (lim->>'engine')::int;
    v_ids := coalesce(v_next, v_ids);
  end if;
  if l.trans_group is not null then
    select array_agg(f.id) into v_next from fuel_figures f where f.id = any (v_ids) and f.trans = l.trans_group;
    v_ids := coalesce(v_next, v_ids);
  end if;
  if l.drive is not null then
    select array_agg(f.id) into v_next from fuel_figures f where f.id = any (v_ids) and (f.drive = l.drive or (f.drive <> '2WD' and l.drive <> '2WD'));
    v_ids := coalesce(v_next, v_ids);
  end if;
  if l.kind is not null then
    select array_agg(f.id) into v_next from fuel_figures f where f.id = any (v_ids) and f.kind = l.kind;
    v_ids := coalesce(v_next, v_ids);
  end if;
  select array_agg(x.id) into v_next from (
    select f.id, rank() over (order by length(rating_words(f.variant)) desc) r from fuel_figures f
     where f.id = any (v_ids) and f.variant is not null and v_words like '%' || rating_words(f.variant) || '%') x where x.r = 1;
  v_ids := coalesce(v_next, v_ids);
  return query select f.* from fuel_figures f where f.id = any (v_ids) order by f.id;
end $$;

-- What a listing says of it: from the least it could be to the most, or nothing when they're too far apart to mean anything.
-- A year's cost is ours, from the litres (or kilowatt hours), our team's price and kilometres; never for a car that does
-- both (a plug-in hybrid's depends on how often it's charged).
create or replace function public.lot_fuel_doc(l public.lots, st jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when x.n = 0 or x.l2 > x.l1 * x.spread or x.k2 > x.k1 * x.spread then null
    else jsonb_strip_nulls(jsonb_build_object(
      'litres', case when x.l1 is not null then jsonb_build_array(x.l1::float8, x.l2::float8) end, 'kwh', case when x.k1 is not null then jsonb_build_array(x.k1::float8, x.k2::float8) end,
      'co2', case when x.c1 is not null and x.l1 is not null then jsonb_build_array(x.c1, x.c2) end, 'range', case when x.r1 is not null then jsonb_build_array(x.r1, x.r2) end,
      'grade', x.grade, 'price', case when x.each is not null then x.price::float8 end, 'km_year', case when x.each is not null then x.km end,
      'cost', case when x.each is not null then jsonb_build_array(round(x.e1 / 100 * x.km * x.price, -1)::int, round(x.e2 / 100 * x.km * x.price, -1)::int) end)) end
  from (select y.*, coalesce(y.l1, y.k1) e1, coalesce(y.l2, y.k2) e2,
          case when y.price is not null and (y.l1 is null) <> (y.k1 is null) then 1 end as each
        from (select z.*, (st->'prices'->>z.grade)::numeric price, (st->>'km_year')::int km, (rating_limits()->>'spread')::numeric spread
              from (select count(*) n, min(litres) l1, max(litres) l2, min(kwh) k1, max(kwh) k2, min(co2) c1, max(co2) c2, min(range_km) r1, max(range_km) r2,
                      case when count(distinct grade) = 1 and count(grade) = count(*) then min(grade) end grade
                    from fuel_figures_of(l)) z) y) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What buyers see on a car's listing (CarRatings in src/lib/carRatings.ts); null for anything else
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_ratings_doc(l public.lots) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st jsonb := ratings_state(); v_models jsonb; v jsonb := '{}'::jsonb; f jsonb;
begin
  if l.category is distinct from 'cars' or l.ratings_off then return null; end if;
  if (st->>'safety')::boolean and l.year is not null then
    select jsonb_agg(jsonb_build_object(
        'name', case when rating_key(r.model) like rating_key(r.make) || '%' then '' else r.make || ' ' end || r.model
          || case when r.kinds = '{ute}' then ' ute' when r.kinds = '{van}' then ' van' else '' end, 'series', r.series,
        'from', r.sold_from, 'to', r.sold_to, 'overall', r.overall, 'driver', r.driver, 'others', r.others, 'avoid', r.avoid, 'group', r.grp, 'pick', r.pick) order by r.sold_from, r.id)
      into v_models from safety_ratings_of(l.make, l.model, l.kind, l.year, concat_ws(' ', l.variant, l.title), (st->>'edition')::int) r;
    v := v || jsonb_build_object('safety', jsonb_build_object('edition', (st->>'edition')::int, 'year', l.year, 'model', nullif(btrim(l.model), ''), 'models', coalesce(v_models, '[]'::jsonb)));
  end if;
  f := lot_fuel_doc(l, st);
  if f is not null then v := v || jsonb_build_object('fuel', f); end if;
  return nullif(v, '{}'::jsonb);
end $$;
create or replace function public.lot_ratings(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select lot_ratings_doc(l) from lots l where l.id = p_lot and l.status not in ('draft', 'scheduled', 'cancelled')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Our team
-- ---------------------------------------------------------------------------------------------------------------------
-- A listing's own, on its staff page: the match can be wrong (a seller gives the wrong year, or two models share a name), so
-- our team can take the ratings off one listing, saying why to its seller, and put them back.
create or replace function public.admin_listing_ratings(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.category is distinct from 'cars' then return null; end if;
  return coalesce(lot_ratings_doc(l), '{}'::jsonb) || jsonb_build_object('off', l.ratings_off);
end $$;
create or replace function public.admin_listing_ratings_set(p_lot bigint, p_off boolean, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_why text := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')); lim jsonb := rating_limits();
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_off and char_length(v_why) not between (lim->>'noteMin')::int and (lim->>'noteMax')::int then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found or l.category is distinct from 'cars' then raise exception 'car_ratings:we couldn''t find that car''s listing'; end if;
  if l.ratings_off = coalesce(p_off, false) then return admin_listing_ratings(p_lot); end if;
  update lots set ratings_off = coalesce(p_off, false) where id = p_lot;
  if p_off and l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'We''ve taken the ratings off your listing',
      'We''ve taken the safety and fuel ratings off your listing' || coalesce(' "' || l.title || '"', '') || ': ' || rtrim(v_why, '.!? ')
        || '. Nothing else about your listing has changed. If its make, model or year is wrong, you can change it from My listings until the first bid.',
      '/sell/dashboard', 'ratings-off:' || p_lot || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return admin_listing_ratings(p_lot);
end $$;

-- The Ratings page: what's on, how many cars for sale have a rating, the ones that don't, and what a year's fuel is worked
-- out on.
create or replace function public.admin_ratings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st jsonb := ratings_state(); v_mark health_marks%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into v_mark from health_marks where key = 'fuel_guide';
  return st || jsonb_build_object('limits', rating_limits(), 'grades', to_jsonb(rating_grades()),
    'models', (select count(distinct code) from safety_ratings where edition = (st->>'edition')::int),
    'cars', (select count(*) from lots where status = 'live' and category = 'cars'),
    'rated', (select count(*) from lots where status = 'live' and category = 'cars' and safety is not null),
    'off', (select count(*) from lots where status = 'live' and category = 'cars' and ratings_off),
    'unrated', (select coalesce(jsonb_agg(to_jsonb(x) order by x.n desc, x.make, x.model), '[]'::jsonb) from (
       select min(make) make, min(model) model, min(year) from_year, max(year) to_year, count(*) n, min(id) lot
         from lots where status = 'live' and category = 'cars' and safety is null and not ratings_off and coalesce(make, '') <> '' and coalesce(model, '') <> ''
        group by rating_key(make), rating_key(model) order by count(*) desc, 1, 2 limit (rating_limits()->>'unrated')::int) x),
    'fuel', jsonb_build_object('models', (select count(*) from fuel_figures), 'at', v_mark.at));
end $$;
create or replace function public.admin_ratings_set(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim jsonb := rating_limits(); v jsonb; v_was jsonb; v_prices jsonb := '{}'::jsonb; g text; x numeric; n int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select value into v_was from settings where key = 'ratings' for update;
  v := coalesce(v_was, '{}'::jsonb);
  if jsonb_typeof(p->'safety') = 'boolean' then v := v || jsonb_build_object('safety', p->'safety'); end if;
  if p ? 'km_year' then
    x := f_num(p->>'km_year');
    if x is null or x <> trunc(x) or x not between (lim->>'kmLow')::int and (lim->>'kmHigh')::int then raise exception 'car_ratings:kilometres a year are a whole number from 1,000 to 60,000'; end if;
    v := v || jsonb_build_object('km_year', x::int);
  end if;
  if jsonb_typeof(p->'prices') = 'object' then
    foreach g in array rating_grades() loop
      if coalesce(p->'prices'->>g, '') = '' then continue; end if;
      x := case when p->'prices'->>g ~ '^\s*\d{1,2}(\.\d{1,3})?\s*$' then btrim(p->'prices'->>g)::numeric end;
      if x is null or x < 0.01 or x > (lim->>'priceHigh')::numeric then raise exception 'car_ratings:a price is in dollars a litre (or a kilowatt hour), from 1 cent to $9.99'; end if;
      v_prices := v_prices || jsonb_build_object(g, x);
    end loop;
    v := v || jsonb_build_object('prices', v_prices);
  end if;
  insert into settings (key, value) values ('ratings', v) on conflict (key) do update set value = excluded.value;
  if (v->>'safety') is distinct from (v_was->>'safety') then n := ratings_refresh(); end if;
  return admin_ratings() || jsonb_build_object('changed', n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Searching by it: migration 127's search_pred(), queue_search_alerts() and search_doc() with the safety filter
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.search_pred(f jsonb, part text) returns text
language plpgsql immutable set search_path = public as $$
declare w text[] := '{}'; p text := search_price(f); n int;
begin
  case part
  when 'view' then
    return case coalesce(nullif(f->>'view', ''), 'live')
      when 'offers' then $s$l.status = 'offers'$s$
      when 'closed' then $s$(l.status in ('sold','passed','offers','referred') and l.ends_at > now() - interval '60 days')$s$
      else $s$l.status = 'live'$s$ end;
  when 'cat' then
    if f->>'cat' = 'cheap' then w := array_append(w, (p || ' < 5000')::text);
    elsif coalesce(f->>'cat', '') <> '' then w := array_append(w, $s$l.category = ($1->>'cat')$s$::text); end if;
    if coalesce(f->>'type', '') <> '' then w := array_append(w, $s$l.kind = ($1->>'type')$s$::text); end if;
  when 'make' then
    if coalesce(trim(f->>'make'), '') <> '' then w := array_append(w, $s$lower(l.make) = lower(trim($1->>'make'))$s$::text); end if;
    if coalesce(trim(f->>'model'), '') <> '' then
      w := array_append(w, $s$lower(l.model) like (replace(replace(replace(lower(trim($1->>'model')), '\', ''), '%', ''), '_', '') || '%')$s$::text);
    end if;
  when 'state' then
    if coalesce(f->>'state', '') <> '' then w := array_append(w, $s$l.state = upper($1->>'state')$s$::text); end if;
    -- a district inside the state (migration 127): one of its council areas, as the reference site searches a district inside a region
    if coalesce(f->>'district', '') <> '' then w := array_append(w, $s$l.district = ($1->>'district')$s$::text); end if;
    -- within a distance of a suburb or postcode (migration 123): a box of latitude first (an index finds it), then the
    -- distance itself; a place there isn't (_o null) keeps nothing
    if coalesce(f->>'near', '') <> '' then
      w := array_append(w, $s$(l.lat between (($1->'_o'->>0)::numeric - ($1->'_o'->>2)::numeric / 111.0) and (($1->'_o'->>0)::numeric + ($1->'_o'->>2)::numeric / 111.0)
        and earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) <= ($1->'_o'->>2)::numeric)$s$::text);
    end if;
  when 'fuel' then if coalesce(f->>'fuel', '') <> '' then w := array_append(w, $s$l.fuel_group = lower($1->>'fuel')$s$::text); end if;
  when 'trans' then if coalesce(f->>'trans', '') <> '' then w := array_append(w, $s$l.trans_group = lower($1->>'trans')$s$::text); end if;
  when 'drive' then if coalesce(f->>'drive', '') <> '' then w := array_append(w, $s$l.drive = upper($1->>'drive')$s$::text); end if;
  when 'rest' then
    if f ? '_lot' then w := array_append(w, $s$l.id = ($1->>'_lot')::bigint$s$::text); end if;
    n := coalesce(jsonb_array_length(case when jsonb_typeof(f->'_w') = 'array' then f->'_w' end), 0);
    for i in 0 .. least(n, 6) - 1 loop
      w := array_append(w, format($s$l.search like ('%%' || ($1->'_w'->>%s) || '%%')$s$, i)::text);
    end loop;
    if f_num(f->>'min') is not null then w := array_append(w, (p || $s$ >= f_num($1->>'min')$s$)::text); end if;
    if f_num(f->>'max') is not null then w := array_append(w, (p || $s$ <= f_num($1->>'max')$s$)::text); end if;
    if f_num(f->>'ymin') is not null then w := array_append(w, $s$l.year >= f_num($1->>'ymin')$s$::text); end if;
    if f_num(f->>'ymax') is not null then w := array_append(w, $s$l.year <= f_num($1->>'ymax')$s$::text); end if;
    if f_num(f->>'km') is not null then w := array_append(w, $s$l.odometer <= f_num($1->>'km')$s$::text); end if;
    if f_num(f->>'hrs') is not null then w := array_append(w, $s$l.hours <= f_num($1->>'hrs')$s$::text); end if;
    if f_num(f->>'ccmin') is not null then w := array_append(w, $s$l.engine_cc >= f_num($1->>'ccmin')$s$::text); end if;
    if f_num(f->>'ccmax') is not null then w := array_append(w, $s$l.engine_cc <= f_num($1->>'ccmax')$s$::text); end if;
    if f_num(f->>'berths') is not null then w := array_append(w, $s$l.berths >= f_num($1->>'berths')$s$::text); end if;
    if f_num(f->>'lenmin') is not null then w := array_append(w, $s$l.length_m >= f_num($1->>'lenmin')$s$::text); end if;
    if f_num(f->>'lenmax') is not null then w := array_append(w, $s$l.length_m <= f_num($1->>'lenmax')$s$::text); end if;
    if f_num(f->>'sale') is not null then w := array_append(w, $s$l.sale_id = f_num($1->>'sale')$s$::text); end if;
    if upper(f->>'lic') in ('C','LR','MR','HR','HC','MC') then
      w := array_append(w, $s$array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper($1->>'lic'))$s$::text);
    end if;
    if f->>'lams' = '1' then w := array_append(w, 'l.lams'::text); end if;
    if f->>'nores' = '1' then w := array_append(w, '(not l.has_reserve or l.reserve_met)'::text); end if;
    if f->>'buynow' = '1' then w := array_append(w, '(l.buy_now_price is not null and l.current_bid < l.buy_now_price)'::text); end if;
    if f->>'free' = '1' then w := array_append(w, 'l.ship_free'::text); end if;
    -- can be picked up (migration 125: Pick-up near me): the reference site's filter shows only listings with pick-up available
    if f->>'pickup' = '1' then w := array_append(w, $s$l.pickup <> 'none'$s$::text); end if;
    -- a car with a safety rating of this many stars or more (migration 158); one that could be either of two goes by the lower
    if f->>'safety' in ('3','4','5') then w := array_append(w, $s$l.safety >= f_num($1->>'safety')$s$::text); end if;
    if f->>'rego' in ('registered','unregistered') then w := array_append(w, $s$l.registration = ($1->>'rego')$s$::text); end if;
    if f->>'runs' = 'drives' then w := array_append(w, $s$l.runs = 'drives'$s$::text); end if;
    if f->>'inspected' = '1' then w := array_append(w, 'l.inspected_at is not null'::text); end if;
    if f->>'wo' = 'clear' then w := array_append(w, $s$l.write_off_status = 'none'$s$::text); end if;
    if f->>'wo' = 'writeoff' then w := array_append(w, $s$l.write_off_status in ('repairable','inspected','statutory')$s$::text); end if;
    if f->>'how' = 'timed' then w := array_append(w, $s$(l.method = 'auction' and l.live_state is null)$s$::text); end if;
    if f->>'how' = 'live' then w := array_append(w, 'l.live_state is not null'::text); end if;
    if f->>'how' = 'tender' then w := array_append(w, $s$l.method = 'tender'$s$::text); end if;
    if f->>'how' = 'auction' then w := array_append(w, $s$l.method = 'auction'$s$::text); end if;
    if f->>'how' = 'classified' then w := array_append(w, $s$l.method = 'classified'$s$::text); end if;
    if f->>'seller' in ('private','business') then w := array_append(w, $s$l.seller_type = ($1->>'seller')$s$::text); end if;
    if upper(f->>'grade') in ('A','B','C','D','E') then w := array_append(w, $s$l.visual_grade <= upper($1->>'grade')$s$::text); end if;
    if f->>'ending' = '1h' then w := array_append(w, $s$l.ends_at <= now() + interval '1 hour'$s$::text); end if;
    if f->>'ending' = 'today' then w := array_append(w, $s$l.ends_at <= now() + interval '24 hours'$s$::text); end if;
    if f->>'ending' = '3d' then w := array_append(w, $s$l.ends_at <= now() + interval '3 days'$s$::text); end if;
  else return null;
  end case;
  return case when cardinality(w) = 0 then null else '(' || array_to_string(w, ' and ') || ')' end;
end $$;

create or replace function public.queue_search_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_minute bigint := floor(extract(epoch from now()) / 60)::bigint;
begin
  with fresh as (
    select * from lots where status = 'live' and published_at > now() - interval '1 day'
  ), nearby as materialized (
    -- where each saved search near a place is (migration 123), worked out once a sweep, not once a listing
    select s.id, place_point(s.query->>'near') o, search_within(s.query->>'within') km
    from saved_searches s where coalesce(s.query->>'near', '') <> ''
  ), m as (
    select s.id, s.user_id, s.label, count(*) cnt,
      string_agg(l.title || ' · ' || case when l.method = 'tender' then 'tender' else '$' || to_char(greatest(l.current_bid, l.start_price), 'FM999,999,990') end,
        E'\n' order by l.ends_at) items
    from saved_searches s left join nearby nb on nb.id = s.id join fresh l on l.published_at > coalesce(s.last_notified_at, s.created_at)
      and (nb.id is null or (l.lat is not null and earth_km(l.lat, l.lng, nb.o[1], nb.o[2]) <= nb.km))
      and (s.f_cat is null or s.f_cat = l.category or (s.f_cat = 'cheap' and greatest(l.current_bid, l.start_price) < 5000))
      and (s.f_type is null or s.f_type = l.kind)
      and (s.f_state is null or s.f_state = l.state)
      and (coalesce(s.query->>'district', '') = '' or l.district = s.query->>'district')
      and (coalesce(s.query->>'safety', '') not in ('3', '4', '5') or l.safety >= f_num(s.query->>'safety'))
      and (s.f_make is null or lower(l.make) = s.f_make)
      and (s.f_model is null or lower(l.model) like s.f_model || '%')
      and (s.f_min is null or greatest(l.current_bid, l.start_price) >= s.f_min)
      and (s.f_max is null or greatest(l.current_bid, l.start_price) <= s.f_max)
      and (s.f_ymin is null or l.year >= s.f_ymin)
      and (s.f_ymax is null or l.year <= s.f_ymax)
      and (s.f_km is null or l.odometer <= s.f_km)
      and (s.f_fuel is null or l.fuel_group = s.f_fuel)
      and (s.f_trans is null or l.trans_group = s.f_trans)
      and (s.f_drive is null or l.drive = s.f_drive)
      and (s.query->>'rego' is null or l.registration = s.query->>'rego')
      and (s.query->>'runs' is null or l.runs = s.query->>'runs')
      and ((s.query->>'inspected') is distinct from '1' or l.inspected_at is not null)
      and ((s.query->>'wo') is distinct from 'clear' or l.write_off_status = 'none')
      and ((s.query->>'wo') is distinct from 'writeoff' or l.write_off_status in ('repairable','inspected','statutory'))
      and ((s.query->>'how') is distinct from 'timed' or (l.method = 'auction' and l.live_state is null))
      and ((s.query->>'how') is distinct from 'live' or l.live_state is not null)
      and ((s.query->>'how') is distinct from 'tender' or l.method = 'tender')
      and ((s.query->>'how') is distinct from 'auction' or l.method = 'auction')
      and ((s.query->>'how') is distinct from 'classified' or l.method = 'classified')
      and ((s.query->>'free') is distinct from '1' or l.ship_free)
      and ((s.query->>'pickup') is distinct from '1' or l.pickup <> 'none')
      and (f_num(s.query->>'sale') is null or l.sale_id = f_num(s.query->>'sale'))
      and (s.f_words = '{}' or not exists (select 1 from unnest(s.f_words) w where l.search not like '%' || w || '%'))
      and (not s.f_extra or (
            ((s.query->>'lams') is distinct from '1' or l.lams)
        and ((s.query->>'nores') is distinct from '1' or not l.has_reserve or l.reserve_met)
        and (s.query->>'lic' is null or array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper(s.query->>'lic')))
        and (f_num(s.query->>'berths') is null or l.berths >= f_num(s.query->>'berths'))
        and (f_num(s.query->>'hrs') is null or l.hours <= f_num(s.query->>'hrs'))
        and (f_num(s.query->>'ccmin') is null or l.engine_cc >= f_num(s.query->>'ccmin'))
        and (f_num(s.query->>'ccmax') is null or l.engine_cc <= f_num(s.query->>'ccmax'))
        and (f_num(s.query->>'lenmin') is null or l.length_m >= f_num(s.query->>'lenmin'))
        and (f_num(s.query->>'lenmax') is null or l.length_m <= f_num(s.query->>'lenmax'))
        and (s.query->>'seller' is null or l.seller_type = s.query->>'seller')
        and (s.query->>'grade' is null or l.visual_grade <= upper(s.query->>'grade'))))
    group by s.id, s.user_id, s.label
  ), upd as (
    update saved_searches s set last_notified_at = now() from m where s.id = m.id returning m.*
  ), t as (
    select u.id sid, u.user_id, u.items,
      u.cnt || ' new match' || case when u.cnt > 1 then 'es' else '' end || ' for “' || u.label || '”' as title,
      p.email, p.mobile, p.mobile_verified, coalesce(p.notify -> 'searches', '{"sms":false,"email":true}'::jsonb) prefs
    from upd u join profiles p on p.id = u.user_id where not p.suspended
  ), app as (
    insert into notifications (user_id, kind, title, body, link, channels)
    select user_id, 'searches', title, items, '/watchlist#searches',
      array_remove(array[case when (prefs->>'sms')::boolean and mobile_verified then 'sms' end,
                         case when (prefs->>'email')::boolean and email is not null then 'email' end], null)
    from t returning 1
  ), sms as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'sms', mobile, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':sms', 9
    from t where (prefs->>'sms')::boolean and mobile is not null and mobile_verified
    on conflict (dedupe_key) do nothing returning 1
  ), em as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'email', email, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':email', 9
    from t where (prefs->>'email')::boolean and email is not null
    on conflict (dedupe_key) do nothing returning 1
  )
  select (select count(*) from app) into n;
  return n;
end $$;

create or replace function public.search_doc(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', l.id, 'status', l.status, 'category', l.category, 'kind', l.kind,
    'make', l.make, 'make_lc', lower(l.make), 'model_lc', lower(l.model),
    'make_model', case when l.make is not null and l.model is not null then l.make || '|' || l.model end,
    'state', l.state, 'district', l.district, 'fuel_group', l.fuel_group, 'trans_group', l.trans_group, 'drive', l.drive, 'search', l.search,
    'price_live', greatest(l.current_bid, l.start_price),
    'price_shown', coalesce(l.sold_price, greatest(l.current_bid, l.start_price)),
    'year', l.year, 'odometer', l.odometer, 'hours', l.hours, 'usage', coalesce(l.odometer, l.hours),
    'engine_cc', l.engine_cc, 'berths', l.berths, 'length_m', l.length_m, 'sale_id', l.sale_id,
    'licence_rank', array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class),
    'lams', l.lams, 'has_reserve', l.has_reserve, 'reserve_met', l.reserve_met,
    'buy_now_price', l.buy_now_price, 'buy_now_open', (l.buy_now_price is not null and l.current_bid < l.buy_now_price),
    'registration', l.registration, 'runs', l.runs, 'inspected', l.inspected_at is not null,
    'write_off_status', l.write_off_status, 'method', l.method, 'live_state', l.live_state,
    'seller_type', l.seller_type, 'visual_grade', l.visual_grade, 'ship_free', l.ship_free, 'pickup_ok', l.pickup <> 'none', 'safety', l.safety,
    'ends_at', l.ends_at, 'published_at', l.published_at, 'promo_rank', l.promo_rank, 'bid_count', l.bid_count,
    'location', case when l.lat is not null and l.lng is not null then jsonb_build_object('lat', l.lat, 'lon', l.lng) end))
$$;

-- migration 140's staff pages, with Ratings, and migration 157's public functions, with a listing's ratings
create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"],
    "security": [], "staff": []}'::jsonb
$$;

create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served', 'lot_background', 'lot_ratings']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['ratings_state()', 'lot_safety()', 'ratings_refresh()', 'fuel_load(jsonb, bigint, boolean)', 'fuel_figures_of(lots)', 'lot_fuel_doc(lots, jsonb)',
      'lot_ratings_doc(lots)', 'lot_ratings(bigint)', 'admin_listing_ratings(bigint)', 'admin_listing_ratings_set(bigint, boolean, text)', 'admin_ratings()', 'admin_ratings_set(jsonb)',
      'queue_search_alerts()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- a listing's own is anyone's to read; our team's are checked inside
  grant execute on function public.lot_ratings(bigint) to anon, authenticated;
  foreach f in array array['admin_listing_ratings(bigint)', 'admin_listing_ratings_set(bigint, boolean, text)', 'admin_ratings()', 'admin_ratings_set(jsonb)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['rating_key(text)', 'rating_words(text)', 'rating_limits()', 'rating_grades()', 'safety_ratings_of(text, text, text, int, text, int)', 'search_doc(lots)'] loop
    execute format('grant execute on function public.%s to anon, authenticated, service_role', f);
  end loop;
end $$;

-- the cars already listed
select public.ratings_refresh();
