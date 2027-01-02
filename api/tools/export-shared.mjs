// node --experimental-strip-types --no-warnings api/tools/export-shared.mjs [--check]
// The shared lists, taken from the rules in src/lib so the website, the API and both native apps never disagree:
// the API's filter checks (api/src/Tyrebiter.Api/Search/shared.json) and the apps' categories, in the reference site's order
// (android/app/src/main/assets/shared.json, ios/Tyrebiter/Resources/shared.json, and the watch app's, ios/Watch/Resources/shared.json).
// CI fails if any is out of date.
import fs from 'node:fs';
import { FILTER_KEYS, SORTS, HOW_SOLD, WRITE_OFFS, SAFETY_RATINGS, CONDITION_FILTERS, ENDINGS, LISTING_TYPES, VEHICLE_SORTS, NO_TRANS_CATEGORIES, NO_WRITE_OFF_CATEGORIES, SHIP_FILTER_CATEGORIES, sortsFor, saveLabel } from '../../src/lib/search.ts';
import {
  BIG_KM_CATEGORIES, CATEGORY_CLEARS, CHIP_TAKES, FILTER_BERTHS, FILTER_BIG_KMS, FILTER_CCS, FILTER_HOURS, FILTER_KMS, FILTER_LENGTHS, FILTER_PRICES,
  FILTER_REGOS, FILTER_SELLERS, FILTER_STATES, FILTER_WORDS, FILTER_YEAR_SPAN, NO_FUEL_CATEGORIES, SAVE_SEARCH, filterCount, paidOrder, filterGroups, filterMakes,
  alsoSee, filterAnyMake, filterDistricts, filterMakeTitle, filterModels, filterYears,
} from '../../src/lib/search.ts';
import { DISTRICTS } from '../../src/lib/districts.ts';
import { STORE_FALLBACK, UPDATE_WORDS, versionOlder } from '../../src/lib/appConfig.ts';
import { STORES_PAGE, STORE_PAGE, COMPARE_PAGE, storeAddress, storeLocationLine, storeMeta, storePlace, storeRecord } from '../../src/lib/pageWords.ts';
import { HELP_PAGE, HELP_TILES, LEGAL_PAGES, helpSearch, legalRuns } from '../../src/lib/pageWords.ts';
// the legal documents the apps show (each opens in the app: Route.legal): never the API terms (the website's, for developers)
const APP_LEGAL = ['terms', 'seller-terms', 'website-terms', 'privacy'];
import { FINANCE_PAGE, INSURANCE_PAGE, financeLink, financeStartPrice, insuranceFeature, insuranceFor, insuranceLink, listingFor, partnerAbout, partnerFees, partnerFits, partnerRange } from '../../src/lib/pageWords.ts';
import { COMPARISON_WARNING, FINANCE_BALLOONS, FINANCE_BOX, FINANCE_FREQS, FINANCE_TERMS, FREQ_LABEL, PERIODS, loan } from '../../src/lib/finance.ts';
import { LEAD_WORDS, REFERRER_NOTE, consentText, isPostcode } from '../../src/lib/partners.ts';
import { STORE_PROMO_SECONDS, STORE_SEARCH_FROM, storeCategories, storeSearch, storeStart } from '../../src/lib/stores.ts';
import { DEALER_SERVICES, REPAIR_LICENCE, REPAIR_LICENCE_MAX, SERVICE_LINK, SERVICE_LINK_MAX, SERVICE_WORDS, serviceTiles } from '../../src/lib/dealerServices.ts';
import { MAKE_CATEGORIES, MAKE_ERRORS, MAKE_KINDS, STORE_MAKES_MAX, authorisedSentence, makeChoices } from '../../src/lib/dealerMakes.ts';
import { MAP_PICTURE, MAP_START, MAP_STEPS, MAP_WORDS, PIN_PICTURE, PIN_SAID, PIN_ZOOM, directionsHref, elsewhereLine, pinText } from '../../src/lib/storeMap.ts';
import { formatAbn } from '../../src/lib/abn.ts';
import { COMPARE_MAX, COMPARE_WORDS, cleanPicks, compareIds } from '../../src/lib/compare.ts';
import { marketCompareRows } from '../../src/lib/compareRows.ts';
import { CAR_RATINGS, RATING_GROUPS, ratingsView, safetyCell } from '../../src/lib/carRatings.ts';
import { ARTICLES_ABOUT, ARTICLE_ART, ARTICLE_PAGE, ARTICLE_SECTIONS, ARTICLE_TOPICS, READING_PAGE, READ_PACE, articleArt, articleByline, articleCount, articleDates, articleDay, articleLine, latestArticles, readMinutes } from '../../src/lib/articles.ts';
import { SHOWROOM_PAGE, VERSION_FACTS, fromLine, hereLine, modelCount, versionNote, versionRows } from '../../src/lib/newCars.ts';
import { CONDITIONS, CONDITION_ERRORS, CONDITION_WORDS, NEW_KM_MAX, NO_CONDITION, conditionFrom, conditionProblem, conditionTag, conditionsFor } from '../../src/lib/newOrUsed.ts';
import { SELLER_TYPE } from '../../src/lib/listing.ts';
import { DRIVES, specLine } from '../../src/lib/vehicles.ts';
import { NEAR_DEFAULT, NEAR_ME, NEAR_SORT, NEAR_WITHIN, NEAR_WORDS, distanceLine, nearLine, nearMeRound, placeLine } from '../../src/lib/places.ts';
import { VIDEO_HOSTS, VIDEO_RX, VIDEO_SHORT_HOSTS, VIDEO_WORDS, youtubeId, youtubeWatch } from '../../src/lib/listingVideo.ts';
import { READER_RX, KIND_WORDS, FLAG_WORDS, STOP, GENERIC_MODELS, GENERIC_MAKES, MODEL_NICKNAMES, PARTS_FOR } from '../../src/lib/search.ts';
import { CAT, CATEGORIES, GOES_WITH, GOES_WITH_LEAD, PARTS_CATEGORIES, PARTS_SUIT, PART_BRANDS, STATE_NAMES, FUELS, LICENCES, TRANS } from '../../src/lib/vehicles.ts';
import { ROAD_VEHICLES } from '../../src/lib/categories.ts';
import { MAKES, MAKE_ALIASES, STATE_WORDS } from '../../src/lib/vehicles.ts';
import { ALL_CATEGORIES, DISCOVER_ORDER, HEADER_WORDS, HOME_TILES, MARKET_CATEGORIES, MARKET_STATES, MARKET_FEES } from '../../src/lib/marketplace.ts';
import { DEFAULT_FEES } from '../../src/lib/types.ts';
import { MECHANIC_FEE_DEFAULT } from '../../src/lib/inspections.ts';
import { BLANK_LISTING, LIST_STEPS, STATES as LIST_STATES, PAY_METHODS, PICKUP, isRoadVehicle, ownBrand, partFacts, partRows } from '../../src/lib/listItem.ts';
import { LISTING_WORDS, LONG_WORD, RIGHTS_EXCLUDED, RIGHTS_LAWFUL, RIGHTS_SPLIT, STORE_WORDS_WHERE, SUBTITLE_MARKS, WORD_MAX } from '../../src/lib/listingWords.ts';
import { MARKET_SELLER_ACKS } from '../../src/lib/marketplace.ts';
import { MARKET_TERMS_VERSION, MARKET_API_TERMS_VERSION, LEGAL_DOCS, legalDoc } from '../../src/content/marketplace.ts';
import { marketplaceSettings } from '../../src/lib/marketplace.ts';
import { PACKAGES, EXTRAS, INCLUDED, PACKAGE_KEYS, PLAN_EXTRAS, RUN_DAYS_MIN, RUN_DAYS_MAX, SUBTITLE_MAX, PARTS_BAND, DEFAULT_BANDS } from '../../src/lib/listingPlans.ts';
import { TZ, ZONE, FEATURED_LABEL } from '../../src/lib/listingPlans.ts';
import { ENQUIRY_KINDS, ENQUIRY_WORDS, HOURS_DAYS, enquiryDay, enquiryTime, hoursLine } from '../../src/lib/enquiries.ts';
import { PICKUP_LINE, PAY_LABEL, isPartsCategory } from '../../src/lib/listItem.ts';
import { AUTH_FREE } from '../../src/lib/balance.ts';
import { ALERT_KINDS } from '../../src/lib/alerts.ts';
import { REMIND_HOURS } from '../../src/lib/reminders.ts';
import { POSTCODE_ALSO, POSTCODE_RANGES, STATE_PLACES, STORE_PROMO_SIZE, STORE_SERVER_WORDS, STORE_STATES, textOn } from '../../src/lib/stores.ts';
import { DEALER_TIERS, DEALER_LEVELS, DEALER_SERVER_WORDS, DEALER_DEFAULT_PRICES, DEALER_DEFAULT_LIMITS, DEALER_WORDS, coveredLine } from '../../src/lib/dealers.ts';
import { STOCK_LIMITS, STOCK_COLUMNS, STOCK_PHOTO_COLUMN, STOCK_VALUES, STOCK_CATEGORY_WORDS, DEALER_STOCK_ACKS, STOCK_WORDS } from '../../src/lib/stockFile.ts';
import { PARTNER_LIMITS, PARTNER_SCOPES, PARTNER_WORDS, partnerMetadata } from '../../src/lib/partnerApi.ts';
import { API_ACKS, API_FIELDS, API_LIMITS, API_WORDS, apiCatalogue } from '../../src/lib/publicApi.ts';
import { ACCOUNT_INVOICE, ACCOUNT_MENU, ACCOUNT_PAY, BILLING_BRANDS, BILLING_SAID, INVOICING_PAGE } from '../../src/lib/billing.ts';
import { STATS_DEVICES, STATS_SHARES_FROM, STATS_SOURCES } from '../../src/lib/storeStats.ts';
import { STATES as PROFILE_STATES } from '../../src/lib/grades.ts';
import { ADS_SWITCH, AD_OPTIONS, AD_REPORT_ERRORS, AD_REPORT_KEYS, AD_REPORT_NOTE_MAX, AD_REPORT_REASONS, adWhy, feedAdSlots } from '../../src/lib/adOptions.ts';
import { LOOK_AGAIN, RECENT_LIMITS, RECENT_PAGE } from '../../src/lib/recentWords.ts';
import { SUGGEST_LIMITS, SUGGEST_SWITCH, SUGGESTIONS } from '../../src/lib/suggestWords.ts';
import { SUGGEST_EMAIL, SUGGEST_EMAIL_LIMITS } from '../../src/lib/suggestEmails.ts';
import { DISCOVER_EMAIL, PROMOTION_LEVELS, PROMOTION_LIMITS } from '../../src/lib/promotions.ts';
import { adChosen, adFor, adSeenBody, boxFor, listingContext, searchContext, NATIVE_SIZE, NATIVE_LOGO } from '../../src/lib/ads.ts';
import { AD_LABEL, IMAGE_EXT, IMAGE_MIME, AD_SPOT_KEYS, AD_LINK, AD_DEFAULTS, AD_EMAIL, AD_SIZES, AD_SPOTS, AD_CHECK_KEYS, AD_NATIVE_CHECK_KEYS, AD_ERRORS, AD_IMAGE_NEEDED, AD_IMAGE_PATH, AD_IMAGE_MAX, NATIVE_MAX, NATIVE_MIN } from '../../src/lib/ads.ts';
import { AD_VIDEO_CHECK_KEYS, AD_VIDEO_ERRORS, AD_VIDEO_EVENTS, AD_VIDEO_PATH, LARGE_SIZE, VIDEO_LIMITS } from '../../src/lib/ads.ts';
import { ACTION_WORDS, CORRECTABLE, ID_STATUSES, LEAD_STATUSES, PARTNER_CATEGORIES, PARTNER_KINDS, PARTNER_STATES, PARTNER_LABELS, PARTNER_NUMBERS, PARTNER_TEXTS } from '../../src/lib/adminActions.ts';
import { INSPECTION_FEATURES, INSURANCE_FEATURES, WARRANTY_FEATURES } from '../../src/lib/finance.ts';
import { SOLD_WINDOW_DAYS } from '../../src/lib/seo.ts';
import { LEAD_KINDS, LEAD_FIELDS, KIND_NOUN } from '../../src/lib/partners.ts';
import { OPTIONAL } from '../../src/lib/outboxWords.ts';
import { SOURCES, SEARCH, SOCIAL, WEBMAIL, TABLET, MOBILE, BOT, LOT_PATH, PAGES, PRIVATE, APP_AGENT, AU_REGIONS, BROWSERS, LINK_BOT, PREFETCH } from '../../src/lib/traffic.ts';
import { URL_QUERY, OWN_ASSETS, EMAIL, JWT, BEARER, SECRET, UUID, IS_UUID, LONG_TOKEN, NUMBER, NORMALISE, NOISE, DIGITS } from '../../src/lib/errorTrack.ts';
import { PAPER_CHARS, PAPER_FONTS } from '../../src/lib/paper.ts';
import { INSIGHT_PERIODS, INSIGHT_SERIES, KPIS, MARKET_KPIS, SOURCE_LABELS } from '../../src/lib/metrics.ts';
import { MOVERS, MARKET_MOVERS, RATIO_KPIS, HEADLINE } from '../../src/lib/insightWords.ts';
import { HOST_WORDS } from '../../src/lib/healthChecks.ts';
import { ACCOUNT_CHANGES, AUTH_WORDS, AUTH_LABELS, AUTH_MAIL, LOGIN_SECURITY, PASSWORD_MIN, EMAIL_MAX, EMAIL_RE, changeLine, changeTitle, securityDate, sessionLine, sessionName, stepLine, stepName } from '../../src/lib/authWords.ts';
import { puzzleRight, puzzleTry } from '../../src/lib/puzzle.ts';
import { CODE_RE } from '../../src/lib/creators.ts';
import { ADMIN_WORDS, AUDIT_TARGETS, SETTING_KEYS } from '../../src/lib/adminWords.ts';
import { SETTING_ROLES, STAFF_ACTIONS, STAFF_DETAILS, STAFF_PAGES, STAFF_REFUSALS, STAFF_SAID, STAFF_SHOWN, STAFF_TOUCH, STAFF_TWO } from '../../src/lib/staffRoles.ts';
import { ASK_WORDS, ASK_PROMPT, askBase, askTools } from '../../src/lib/askWords.ts';
import { SCREEN_ASK, SCREEN_LIMITS, SCREEN_NOTES, SCREEN_PHOTO, screenReasonsFor, screenSystem, screenTool } from '../../src/lib/screenWords.ts';
import { FIX_WORDS, ISSUE_HOW, SENSITIVE, READABLE } from '../../src/lib/claudeBrief.ts';
import { SECRET as AUDIT_SECRET } from '../../src/lib/redact.ts';
import { QUICK_FIXES } from '../../src/lib/healthChecks.ts';
import {
  ACCOUNT_ROWS, BIRTHDAY, INTENTS, JOIN_AGREE, JOIN_NOTE, JOIN_PERKS, JOIN_WORDS, MEMBERSHIPS, MEMBERSHIP_WORDS, NOTIFICATIONS_EMPTY, NOTIFICATIONS_LINE, PURCHASES_EMPTY, PURCHASES_TITLE,
  membershipLine, newName, sameName, sellingAsLine,
  SELLING_LINE, SETTINGS_WORDS, SIDE_HEADINGS, accountStatus, joinStepList, purchaseTag, suspendedLine,
} from '../../src/lib/memberWords.ts';
import { SPINS_PAGE, SPIN_LIMITS, SPIN_VIEW, SPIN_WORDS, spinAngle, spinFrame, spinLine, spinStep, startingAt } from '../../src/lib/spins.ts';
import { CAPTURE, LAP_SAYS, SPIN_APP, onItsSide, lapEnough, lapPart, lapPictures, lapStart, lapStep, spinJobState, spinMatches, stockProblem, timedPictures, timedStart, timedStep, tiltOf, tipOf, turnedBy } from '../../src/lib/spinCapture.ts';
import { SCAM_SIGNS, SCAM_WORDS, scamLines } from '../../src/lib/scamWords.ts';
import { CHAT_LIMITS, CHAT_REPORT_REASONS, CHAT_SAID, CHAT_WHY, CHAT_WORDS, chatClean, chatEndedLine, chatFrom, chatLastLine, chatProblem, chatWhen } from '../../src/lib/chatWords.ts';
import { SHOP_LIMITS, SHOP_SAID, SHOPIFY, WOOCOMMERCE } from '../../src/lib/shopWords.ts';
import { INSIDES_PAGE, INSIDE_LIMITS, INSIDE_VIEW, INSIDE_WORDS, insideAim, insideAngle, insideDrag, insideFacing, insideFacingLine, insideFocal, insideProject, insideStart, insideTurn, insideZoom, insideLine, panoramaProblem } from '../../src/lib/insides.ts';
import { SPOTS_PAGE, SPOT_ERRORS, SPOT_KINDS, SPOT_KIND_KEYS, SPOT_LIMITS, SPOT_WORDS, spotAt, spotOffset, spotPlace, spotProblem } from '../../src/lib/spinSpots.ts';
import { BLUR_LIMITS, BLUR_PAGE, BLUR_WORDS } from '../../src/lib/spinBlur.ts';
import {
  BACKGROUND, BACKGROUND_LIMITS, BACKGROUND_OFFER, BACKGROUND_PAYS, BACKGROUND_PLANS, BACKGROUND_SAID, BACKGROUND_SALE, BACKGROUND_SELLER, IDENTITY, SAME_MAKES, VIN_OPTIONAL,
  BACKGROUND_BRIEF, backgroundBrief, backgroundFoot, backgroundLook, backgroundRows, backgroundWhyNot, offerCheckLine, planCheckLine, recordDay, recordPlace, registrationLine, sellerCheck,
  sellerBackgroundAct, sellerBackgroundLines,
} from '../../src/lib/background.ts';
import { COURIER_FORM, COURIER_HELP, COURIER_LIMITS, COURIER_NEVER, COURIER_PAGE, COURIER_PLACES, COURIER_PROBLEMS, COURIER_SAID, COURIER_SALE, ESTIMATE_WORDS, PARCEL_LIMITS, PARCEL_PROBLEMS, PARCEL_WORDS, courierAnswer, courierAsked, courierFacts, courierOver, courierAgree, courierDayLine, courierOption, courierUnder, courierPickup, courierProblem, courierSaleLine, courierTodo, estimatePlace, parcelDraft, parcelFrom, parcelLine, parcelProblem, parcelStarted, withEstimate } from '../../src/lib/courier.ts';
import { DEFAULT_SERVICE_PRICES, SERVICE_NAMES, SERVICE_PAY, SERVICE_SAID, serviceCan, serviceGo, serviceWay } from '../../src/lib/services.ts';
import { ASKING_MAX, PRICE_STEP, PRICE_TYPES, PRICE_WAYS, PRICE_WAY_CATEGORIES, PRICE_WAY_ERRORS, askingShort, askingText, askingView, beforeGst, fullPrice, priceShows, priceTypesFor, saleShows, withGst } from '../../src/lib/priceWays.ts';
import { COMPARISON_BASES, OFFER_PICTURE, OFFER_PICTURE_SIZE, OFFER_VIEW } from '../../src/lib/listingOffers.ts';
import { REPORT as HISTORY, REPORT_LIMITS, REPORT_PAGE, REPORT_SAID } from '../../src/lib/vehicleReport.ts';
import { MONTH_END } from '../../src/lib/monthEnd.ts';
import { BEFORE_YOU_BUY, INSPECTIONS_PAGE, MECHANICS_PAGE, PARTNER_CARD, inspectorFacts, nearState, partnerFrom, partnerPlaces, partnersFor, reportGo, workshopAway, workshopsFound } from '../../src/lib/beforeYouBuy.ts';
import { PAGE_STATES, POST_STATUSES, STATUS_SITE_TIMES } from '../../src/lib/statusWords.ts';
import { BACKUP_HEALTH, CITY_LIMITS } from '../../src/lib/cityWords.ts';
import { SWITCHES, SWITCH_KEYS } from '../../src/lib/earlyWords.ts';
import { STATUS_SITE, serverNow } from '../../src/lib/statusSite.ts';
import { OUTSIDE, OUTSIDE_TROUBLE, outsidePosts } from '../../src/lib/outside.ts';
import { APP_STATUS, APP_STATUS_TIMES, appBanner, appReach, appTop, statusPageFor, troubled } from '../../src/lib/appStatus.ts';
import { STEADY, TROUBLE, fromLine as steadyFrom, noAnswer, oldBy, pressAgain, pressSaid, saysNothing, waitBefore } from '../../src/lib/steady.ts';
import { LIVE, askAgainIn, bidsNow, isLeading, isWinner, liveAddress, lookAddress, lookAgainIn, lookAsWell, toFollow } from '../../src/lib/livePrices.ts';
import { clockAhead, clockHeard } from '../../src/lib/serverClock.ts';
import { readHealth } from '../../src/lib/watchWords.ts';
import { WATCH_LIMITS, WATCH_MINUTE } from '../../src/lib/watchLimits.ts';
import { DISPUTE_ERRORS, DISPUTE_LIMITS, DISPUTE_OUTCOMES, DISPUTE_REASONS, DISPUTE_WORDS, disputeFacts, disputeFrom, disputeLine, disputeTextProblem, disputeWhen, partyName, reasonWhy } from '../../src/lib/disputes.ts';
import { BLANK_TEMPLATE, COMBINE_MAX, TEMPLATES_PAGE, TEMPLATE_MAX, TEMPLATE_NAME_MAX, templateLines, timeRows } from '../../src/lib/shipTemplates.ts';
import { EMAIL_ONLY_ALERTS, MARKET_ALERT_NOTE, MARKET_ALERT_ROWS, alertOn } from '../../src/lib/alerts.ts';
import { FAVOURITE_HINT, REMIND_CHOICES, REMIND_HINT, REMIND_SHORT, REMIND_WORDS, WATCH_NOTE_MAX, remindLabel, remindOption } from '../../src/lib/reminders.ts';
import {
  NOTE_ADD, NOTE_HINT, NOTE_PLACEHOLDER, SEARCHES_EMPTY, SELLERS_EMPTY, WATCH_EMPTY, WATCH_SORTS, WATCH_TABS, WATCH_TOAST, outbidOn, reserveTag, watchResult,
  watchState, watchSummary,
  BID_GATE, BID_WORDS, BUY_NOW, CLOSED_WORDS, CONFIRM_BID, LOT_WORDS, OFFER, PURCHASE, QUESTION, REPORT, SEE_PURCHASE, accountNote,
  ASKING_WORDS, askingLine, listedAgo, locatedLine, watchedLine, phoneShown, ON_SALE, saleLines, moreFromLine, seeAllLine, todayLine,
  WATCH_OFFER, watchOfferLines,
  bidSaid, bidUntilClose, bidWhen, payWays, referredLine, soldLine,
  BUY_ONLY, SOLD_BY_OFFER, availableLine, boughtLine, saleWhat, soldCountLine, gstLine,
} from '../../src/lib/buyWords.ts';
import { BIDDING, bidAuto, bidButton, bidCheck, bidDone, bidEither, bidFront, bidHint, bidLeast, bidMost, bidNext, bidProblem, bidStart, bidTag, bidYours } from '../../src/lib/bidding.ts';
import { MARKET_RESERVE_NOTE, MARKET_SAFE_LINE, PAY_SELLER_STEPS, PAY_SELLER_WARNING } from '../../src/lib/marketplace.ts';
import { consumerRights, rightsLine } from '../../src/lib/listing.ts';
import { CHANGE_DAYS, COMMENT_MAX, FEEDBACK_ASK, FEEDBACK_DAYS, FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, RATING_KEYS, REPORT_PROMISE, commentProblem, sinceLine, summaryLine } from '../../src/lib/feedback.ts';
import { deliveryLines, paymentLines } from '../../src/lib/listItem.ts';
import { ARRANGE_WORDS, CANCEL_WORDS, CARD_SHIP, CUTOFFS, DELIVERY_WORDS, DELIVER_TO, HANDLING_DAYS, SHIP_DESTS, SHIP_MAX, SHIP_STATES, SHIP_TIMES, SHIP_WORDS, arriveLine, cancelLine, cancelledLine, cardShipping, cleanShipTo, costText, destOnly, dispatchLine, reachProblem, refundLine, saleArranged, sendByLine, shipDestName, shipPlace, shipToLine, shipToProblem, shipTotal, shippingCell, toSendList, trackingLine } from '../../src/lib/shipping.ts';
import { nextBid } from '../../src/lib/live.ts';
import { KIND_ART, QUANTITY_MAX, SALE_KINDS, detailFields, fillFromTitle, filledIn, offerTitle, pickCondition, saleKindsFor, suggestTitle } from '../../src/lib/listItem.ts';
import { TRANSMISSIONS as SELL_TRANSMISSIONS, FUELS as SELL_FUELS } from '../../src/lib/sellForm.ts';
import { SELL_PAGE, LIST_DONE, LIST_GATE, LIST_PAGE, LIST_PHOTOS, LIST_WORDS, PLAN_WORDS, TITLE_EXAMPLES, partAsks, planUnder } from '../../src/lib/sellWords.ts';
import { DECIDE, MY_STATUS, MY_STATUS_ASKING, MY_TABS, MY_WORDS, RESERVE_WORDS, SALE_WORDS, SELLER_Q, askedDay, myListingsTab } from '../../src/lib/sellWords.ts';
import { FAILED_SALE_REASONS, MARKET_RELIST_LINE, SELLER_PAID_STEPS } from '../../src/lib/marketplace.ts';
import { FIXED_OFFER_BUY, FIXED_OFFER_LIMITS, FIXED_OFFER_SEND, fixedOfferLines, fixedOfferSentLines, fixedOfferWatchLine } from '../../src/lib/fixedOffers.ts';
import {
  MAKE_OFFER, OFFER_CLOSED, OFFER_LIMITS, SELL_OFFERS, acceptAskLine, counterHint, counterProblem, earlierOfferLine, myOfferLines, offerDeliveryLine, offerHint, offerMoney,
  offerProblem, offerRange, offerWatchLine, offersNowLine, offersToAnswer, sellerOfferLines, takesOffers,
} from '../../src/lib/makeOffer.ts';
import { CASHOUT_WAIT, cashoutLines } from '../../src/lib/cashout.ts';
import { FELL_THROUGH, FELL_THROUGH_BUYER, FELL_THROUGH_LIMITS, brisbaneWhen, fellThroughBuyerLines, fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem, fellThroughSellerLine } from '../../src/lib/fellThrough.ts';
import { PRICE_TEST_WORDS, priceTestLine, usualLine } from '../../src/lib/priceTests.ts';
import { FEE_REFUND_LIMITS, REFUNDS_PAGE, refundPaper, refundWhere, refundWhy } from '../../src/lib/refunds.ts';
import { CARD_BRANDS, PAY_CARD, SAVED_CARDS_PAGE, SAVED_CARD_LIMITS, SAVED_CARD_SAID, cardEnds, cardExpiry, cardFunding, cardLine, cardName, cardState } from '../../src/lib/savedCards.ts';
import { SAVED_SEARCHES, SAVED_SEARCH_LIMITS, isNew, newCount, newLine, savedFirst, savedParams } from '../../src/lib/savedSearches.ts';
import { ALERT_BUTTONS, ALERT_SAID, alertFailed } from '../../src/lib/alertActs.ts';
import { APP_SHORTCUTS, SIRI, WRIST } from '../../src/lib/glanceWords.ts';
import { AUTOPAY_BALANCE, AUTOPAY_LIMITS, AUTOPAY_SAID, PAY_AUTOPAY, balanceLine as autopayBalanceLine, chargeDay, nextChargeDay, owesLine as autopayOwesLine } from '../../src/lib/autopay.ts';
import { PHOTO_LIMITS, PHOTO_SAID, PHOTO_SEARCH } from '../../src/lib/photoSearchWords.ts';
import { PHOTO_ASK, PHOTO_TOOL, photoSystem, photoTool } from '../../src/lib/photoSearch.ts';
import * as TITLES from '../../src/lib/titleCategory.ts';
import { DESCRIBE_AGAIN, DESCRIBE_ASK, DESCRIBE_FACTS, DESCRIBE_GROUPS, DESCRIBE_LIMITS, DESCRIBE_SAID, DESCRIBE_SENT, DESCRIBE_TOOL, DESCRIBE_WORDS, describeSystem, describeTagsFor, describeTool } from '../../src/lib/describe.ts';
import { PRICE_GUIDE, PRICE_GUIDE_LIMITS, priceGuideView } from '../../src/lib/priceGuide.ts';
import { VALUE_CATEGORIES, VALUE_LIMITS, VALUE_PAGE, VALUE_PLATE, VALUE_SAID, askFrom, askParams, plateNotes, plateTopUp, plateView, startForm, startParams, valueHasKm, valueMakes, valueMark, valueModels, valueTitle, valueView, valueWhat } from '../../src/lib/carValue.ts';
import { EDIT_LOCK_DAYS, EDIT_NOTE, EDIT_NOTE_ASKING, EDIT_NOTE_BUY, EDIT_WORDS, editLockHint, editState } from '../../src/lib/listItem.ts';
import { RELIST_WORDS, planName, runLine } from '../../src/lib/listingPlans.ts';
import { CLASSIFIED_BAND, DEFAULT_END_HOUR, DEFAULT_RUN_DAYS, END_HOUR_CHIPS, RUN_DAY_CHIPS, closeAt, closeLabel, closesLine, hourLabel } from '../../src/lib/listingPlans.ts';
import {
  AUTH_UNLOCKS, BALANCE_PAYS, ENTRY_LABEL, GST_RECEIPTS_LINE, METHOD_LABEL, TOPUP_ARRIVES, TOPUP_CHECK, authenticateLine, balanceRules, gstMonthName,
  leastTopUp, minWithdrawal, topUpFee, topUpFeeLine, withdrawLine, withdrawalPayout,
} from '../../src/lib/balance.ts';
import { DELETE_PAGE } from '../../src/lib/pageWords.ts';
import { PHOTO_RESIZABLE, PHOTO_WIDTHS, photoPixels, sizedPhoto } from '../../src/lib/photoSizes.ts';
import { BUSY, HELD, MOVING, ONCE, TOO_FAST } from '../../src/lib/errorWords.ts';
import { CARD_FIELDS } from '../../src/lib/cardFields.ts';
import { LATE_BID_MINUTES, ago, dateLong, dateTime, maskMobile, money, moneyAuto, timeLeft } from '../../src/lib/format.ts';

/** A page's words for the apps: as they are, and a sentence made by a function with its blanks in braces (one that isn't
 *  named is left out). */
const inBraces = (words, blanks) => Object.fromEntries(Object.entries(words).filter(([k, v]) => typeof v !== 'function' || blanks[k])
  .map(([k, v]) => [k, typeof v === 'function' ? v(...blanks[k]) : Array.isArray(v) ? [...v] : v]));
/** A day to write into a sentence, and the words it comes out as, to put the blank in its place. */
const MADE = '2026-12-20T23:10:00Z', MADE_DAY = '21 December 2026';

// what a seller can pick about it, by group, with the categories each is for (null: every category), as the API and the
// apps read them (src/lib/describe.ts)
const describeGroups = () => DESCRIBE_GROUPS.map((g) => ({ key: g.key, label: g.label, one: !!g.one,
  tags: g.tags.map((t) => ({ key: t.key, label: t.label, cats: t.cats ? [...t.cats] : null })) }));
// the price guides priceGuideView()'s cases say (price_guide()'s answers, migration 143)
const GUIDE_CASES = [
  { why: null, parts: false, how: 'near', sold: { n: 12, low: 19000, mid: 20000, high: 22000 }, auctions: { closed: 9, sold: 6, start: 10000 }, for_sale: { n: 1234, low: 21000, high: 25000 } },
  { why: null, parts: false, how: 'model', sold: { n: 5, low: 8600, mid: 9100, high: 12500.5 }, auctions: { closed: 6, sold: 3, start: null }, for_sale: null },
  { why: null, parts: true, how: 'words_make', sold: { n: 5, low: 210, mid: 220, high: 230 }, auctions: null, for_sale: null },
  { why: null, parts: true, how: 'words', sold: null, auctions: null, for_sale: { n: 7, low: 35, high: 49.5 } },
  { why: null, parts: false, how: 'any', sold: null, auctions: { closed: 4, sold: 4, start: 900 }, for_sale: null },
  { why: 'details', parts: false }, { why: 'details', parts: true }, { why: 'category' }, null,
  // adjusted to its year, or its year and kilometres, first (migration 161)
  { why: null, parts: false, how: 'near', moved: 'both', sold: { n: 8, low: 19000, mid: 20000, high: 22000 }, auctions: null, for_sale: null },
  { why: null, parts: false, how: 'model', moved: 'year', sold: { n: 6, low: 8600, mid: 9100, high: 12000 }, auctions: null, for_sale: null },
  { why: null, parts: false, how: 'model', moved: 'year', sold: null, auctions: null, for_sale: { n: 6, low: 8600, high: 12000 } },
];

// a regular expression as the website wrote it (JsRegex.cs runs it with JavaScript's meaning)
const rx = (re) => ({ source: re.source, flags: re.flags });

// the paperwork's fonts as pdf-lib measures them (src/lib/paper.ts; Paper.cs): each character's width, and the kerning
// between each pair of characters that has one
const chars = Array.from(PAPER_CHARS);
const glyphOf = (font, c) => font.encodeTextAsGlyphs(c)[0];
const metricsOf = (font) => ({
  widths: chars.map((c) => font.font.getWidthOfGlyph(glyphOf(font, c).name) || 250),
  kern: Object.fromEntries(chars.flatMap((a) => chars.map((b) => [a + b, font.font.getXAxisKerningForPair(glyphOf(font, a).name, glyphOf(font, b).name) || 0])).filter(([, k]) => k !== 0)),
});

// what the native apps share with the website: the categories in the reference site's order, each state's clock, and the
// words the listing pages use (the apps never retype them)
// a set of words as the apps read them: the strings, lists and records (the sentences with a number in them are the apps'
// own, held to these by the cases below)
const statics = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== 'function'));
// a sentence that counts, as the apps write it: with none, with one, and with more ("{n}" where the number goes)
const counted = (say) => ({ none: say(0), one: say(1), many: say(2).replace('2', '{n}') });
// where a legal page's line says the document's version
const VERSION = '{version}';
// a status's words and colour, the colour by the theme's own name ("var(--sun)" is "sun")
const statusWords = (o) => Object.fromEntries(Object.entries(o).map(([k, [label, colour]]) => [k, { label, colour: colour.replace(/^var\(--(.+)\)$/, '$1') }]));
// List an item's details step, as the apps draw it: each field of a category with its label, how it's entered, its choices
// and example (the websites draw the same fields from detailFields() and LIST_WORDS)
function appFields(category) {
  const W = LIST_WORDS;
  if (isPartsCategory(category)) {
    return [
      { key: 'condition', label: W.condition, input: 'choice', choices: conditionsFor(category, false).map(([value, label]) => ({ value, label })) },
      ...partAsks(category).map(([key, label, placeholder]) => ({ key, label, input: 'text', placeholder })),
    ];
  }
  const choices = (list) => list.map(([value, label]) => ({ value, label }));
  const field = {
    // new, a demonstrator (only a business is offered it) or used, which is what it starts as (migration 168)
    condition: {
      label: CONDITION_WORDS.label, input: 'choice', start: conditionFrom(category), hints: CONDITION_WORDS.hints,
      choices: conditionsFor(category, true).map(([value, label]) => ({ value, label, ...(value === 'demo' ? { business: true } : {}) })),
    },
    make: { label: W.make, input: 'text', placeholder: W.makeExample(category) }, model: { label: W.model, input: 'text' },
    variant: { label: W.variant, input: 'text' }, year: { label: W.year, input: 'number', placeholder: '2018', max: 4 },
    odometer: { label: W.odometer, input: 'number', placeholder: '84000' }, hours: { label: W.hours(category, CAT[category]?.usage), input: 'number' },
    transmission: { label: W.transmission, input: 'choice', choices: choices(SELL_TRANSMISSIONS) },
    fuel: { label: W.fuel, input: 'choice', choices: choices(SELL_FUELS.map((x) => [x, x])) },
    engine_cc: { label: W.engine, input: 'number' }, gvm_kg: { label: W.gvm, input: 'number', hint: W.gvmHint }, berths: { label: W.berths, input: 'number' },
    length_m: { label: W.length, input: 'decimal' }, colour: { label: W.colour, input: 'text' },
    lams: { label: W.lams, input: 'choice', choices: choices([['yes', 'Yes'], ['no', 'No']]) },
    registration: { label: W.registration, input: 'choice', choices: choices([['registered', W.registered], ['unregistered', W.unregistered]]) },
  };
  return detailFields(category).map((key) => ({ key, ...field[key] }));
}

const apps = {
  categories: DISCOVER_ORDER.map((k) => ({
    key: k, label: CAT[k].label, short: CAT[k].short, backdrop: CAT[k].backdrop, silhouette: CAT[k].silhouette,
    parts: isPartsCategory(k), kinds: Object.fromEntries(CAT[k].kinds),
    // parts and gear: the rows of its details beside its condition and type ("Suits", or its own brand, model or size)
    ...(isPartsCategory(k) ? { rows: partRows(k) } : {}),
  })),
  zones: Object.fromEntries(Object.keys(TZ).map((s) => [s, { tz: TZ[s], name: ZONE[s] }])),
  // the reference site's six home tiles, in its order: Discover's row, then "All categories"
  homeTiles: HOME_TILES,
  // photos at the size they're shown (src/lib/photoSizes.ts, Fastly's Image Optimizer): the widths a listing photo or a
  // store's picture comes in, and which addresses can be asked for one (case-insensitive: app.json's sizedPhoto cases)
  photos: { widths: [...PHOTO_WIDTHS], resizable: PHOTO_RESIZABLE.source },
  words: {
    pickup: PICKUP_LINE, pay: PAY_LABEL, authFree: AUTH_FREE, featured: FEATURED_LABEL,
    // the header's words (src/lib/marketplace.ts), the reference site's: the apps log in, sign up and log out in them too
    header: HEADER_WORDS, allCategories: ALL_CATEGORIES,
    // signing in and joining (src/lib/authWords.ts, memberWords.ts): the API answers in these words too
    auth: AUTH_WORDS, authLabels: AUTH_LABELS, loginSecurity: LOGIN_SECURITY, accountChanges: ACCOUNT_CHANGES, statePlaces: STATE_PLACES, passwordMin: PASSWORD_MIN, emailPattern: EMAIL_RE.source,
    join: {
      ...JOIN_WORDS, agree: JOIN_AGREE, perks: JOIN_PERKS, note: JOIN_NOTE, side: SIDE_HEADINGS,
      intents: INTENTS.map(([value, label]) => ({ value, label })),
    },
    // My Tyrebiter (memberWords.ts): the rows under "Your account." and the settings' words
    account: {
      rows: ACCOUNT_ROWS, settings: SETTINGS_WORDS, purchasesTitle: PURCHASES_TITLE, purchasesEmpty: PURCHASES_EMPTY, sellingLine: SELLING_LINE,
      // personal and business memberships (migration 87): the join page's choice, the Membership panel, List an item's line
      membership: { ...MEMBERSHIP_WORDS, kinds: MEMBERSHIPS.map(([value, label, line]) => ({ value, label, line })) },
      // a date of birth (migration 183): why it's asked for, and when it is again
      birthday: BIRTHDAY,
    },
    notifications: { line: NOTIFICATIONS_LINE, empty: NOTIFICATIONS_EMPTY },
    // 360° spins (src/lib/spins.ts, migration 88): the viewer on a listing and the tag on its card
    spins: { ...Object.fromEntries(Object.entries(SPIN_VIEW).filter(([, v]) => typeof v === 'string')), label: SPIN_VIEW.label('{title}'),
      loading: SPIN_VIEW.loading('{pct}'), angle: SPIN_VIEW.angle('{deg}'),
      // and its 360° photo of the inside (src/lib/insides.ts, migration 136): Outside and Inside in the spin, and where it's facing
      ...Object.fromEntries(Object.entries(INSIDE_VIEW).filter(([, v]) => typeof v === 'string')), insideLabel: INSIDE_VIEW.insideLabel('{title}'),
      turnedRight: INSIDE_VIEW.turnedRight('{deg}'), turnedLeft: INSIDE_VIEW.turnedLeft('{deg}') },
    // the inside's view (insides.ts): how wide it starts, how far it zooms, how far it looks up and down
    insides: { fovStart: INSIDE_LIMITS.fovStart, fovMin: INSIDE_LIMITS.fovMin, fovMax: INSIDE_LIMITS.fovMax, pitchMax: INSIDE_LIMITS.pitchMax },
    // hotspots on a spin and its inside (src/lib/spinSpots.ts, migration 144): each kind's name and colour (the palette's
    // own: blue and urgent), in order, and the viewer's words (a sentence's blanks in braces)
    spots: { kinds: SPOT_KIND_KEYS.map((key) => ({ key, name: SPOT_KINDS[key].name, colour: SPOT_KINDS[key].colour })),
      words: { ...Object.fromEntries(Object.entries(SPOT_WORDS).filter(([, v]) => typeof v === 'string')), dot: SPOT_WORDS.dot('{kind}', '{label}'),
        count: SPOT_WORDS.count(2).replace('2', '{n}'), one: SPOT_WORDS.count(1), photo: SPOT_WORDS.photo('{label}'), video: SPOT_WORDS.video('{label}'),
        turnTo: SPOT_WORDS.turnTo('{label}') } },
    // making a listing's spin in the apps (src/lib/spinCapture.ts, build 17): the camera's numbers, the inside's and a hotspot's,
    // what it says on the way round, and the words of the dealer dashboard's own page (a sentence's blanks in braces)
    spinMake: {
      limits: { ...CAPTURE, minFrames: SPIN_LIMITS.minFrames, longSide: SPIN_LIMITS.longSide, quality: SPIN_LIMITS.quality, frameBytes: SPIN_LIMITS.frameBytes },
      inside: { width: INSIDE_LIMITS.width, height: INSIDE_LIMITS.height, smallWidth: INSIDE_LIMITS.smallWidth, smallHeight: INSIDE_LIMITS.smallHeight, minWidth: INSIDE_LIMITS.minWidth,
        ratioSlack: INSIDE_LIMITS.ratioSlack, qualities: [...INSIDE_LIMITS.qualities], largeBytes: INSIDE_LIMITS.largeBytes, smallBytes: INSIDE_LIMITS.smallBytes },
      spot: { ...SPOT_LIMITS },
      says: LAP_SAYS,
      app: { ...inBraces(SPIN_APP, { round: ['{pct}'], lens: ['{zoom}'], sending: ['{pct}'], waitsListing: ['{stock}'], sent: ['{title}'] }),
        pictures: SPIN_APP.pictures(2).replace('2', '{n}'), picture: SPIN_APP.pictures(1) },
      page: { ...inBraces(Object.fromEntries(['title', 'noPackage', 'noPackageOwner', 'noPackageTeam', 'notLive', 'none', 'stock', 'draft', 'scheduled', 'noSpin', 'look', 'turn', 'turned', 'remove', 'removeAsk',
        'removeYes', 'removeNo', 'removed', 'loading', 'failed', 'again', 'makerTitle', 'preview', 'otherWay', 'first', 'firstSet', 'cancel'].map((k) => [k, SPINS_PAGE[k]])), { stock: ['{stock}'], makerTitle: ['{title}'] }), rules: SPINS_PAGE.rules.filter((r) => !r.startsWith('Make it from a walk-around video')),
        ...Object.fromEntries(['video', 'photos', 'app'].map((source) => [`from_${source}`, spinLine({ frames: '{n}', source, made_at: MADE, by: null }).replace(MADE_DAY, '{day}')])),
        by: spinLine({ frames: 1, source: 'app', made_at: MADE, by: '{by}' }).split(MADE_DAY)[1] },
      blur: inBraces(BLUR_PAGE, { notBlurred: ['{why}'] }),
      spots: { ...inBraces(SPOTS_PAGE, { photoNumber: ['{n}'], title: ['{title}'], removeAsk: ['{label}'], most: ['{n}'] }), open: SPOTS_PAGE.open(0), openSome: SPOTS_PAGE.open(2).replace('2', '{n}'),
        point: SPOTS_PAGE.points(1), points: SPOTS_PAGE.points(2).replace('2', '{n}'), line: SPOTS_PAGE.line(0, 0), lineOutside: SPOTS_PAGE.line(2, 0).replace('2', '{outside}'),
        lineInside: SPOTS_PAGE.line(0, 3).replace('3', '{inside}'), lineBoth: SPOTS_PAGE.line(2, 3).replace('2', '{outside}').replace('3', '{inside}') },
      spotErrors: SPOT_ERRORS,
      insides: { ...inBraces(INSIDES_PAGE, { makerTitle: ['{title}'], saving: ['{pct}'] }), line: insideLine({ made_at: MADE, by: null }).replace(MADE_DAY, '{day}') },
    },
    // a listing's video (src/lib/listingVideo.ts, migration 124): List an item's field, the page in the listing's photos,
    // and the links a seller pastes (the patterns, run with JavaScript's meaning: app.json's youtubeId cases)
    video: { words: { ...Object.fromEntries(Object.entries(VIDEO_WORDS).filter(([, v]) => typeof v === 'string')), noRoom: VIDEO_WORDS.noRoom('{max}'),
      playLabel: VIDEO_WORDS.playLabel('{title}') }, rx: { ...VIDEO_RX }, hosts: [...VIDEO_HOSTS], shortHosts: [...VIDEO_SHORT_HOSTS] },
    // the alerts a member chooses (alerts.ts): email and push only in the marketplace
    alerts: { kinds: [...ALERT_KINDS], rows: MARKET_ALERT_ROWS.map(([kind, label]) => ({ kind, label })), note: MARKET_ALERT_NOTE, emailOnly: [...EMAIL_ONLY_ALERTS] },
    // watchlist reminders and favourite sellers (reminders.ts)
    remind: {
      choices: REMIND_CHOICES.map(([hours, label]) => ({ hours, label })), short: REMIND_SHORT.map(([hours, label]) => ({ hours, label })),
      ...REMIND_WORDS, hint: REMIND_HINT, favouriteHint: FAVOURITE_HINT, noteMax: WATCH_NOTE_MAX,
    },
    // the watchlist (buyWords.ts)
    watch: {
      tabs: WATCH_TABS.map(([key, label]) => ({ key, label })), sorts: WATCH_SORTS.map(([key, label]) => ({ key, label })), empty: WATCH_EMPTY,
      searchesEmpty: SEARCHES_EMPTY, sellersEmpty: SELLERS_EMPTY, noteHint: NOTE_HINT, noteAdd: NOTE_ADD, notePlaceholder: NOTE_PLACEHOLDER,
      back: WATCH_TOAST.back, failed: WATCH_TOAST.failed,
    },
    // the balance (balance.ts): what authentication unlocks, what it pays, its entries and how a top-up is paid
    balance: {
      unlocks: AUTH_UNLOCKS, pays: BALANCE_PAYS, entries: ENTRY_LABEL, methods: METHOD_LABEL, check: TOPUP_CHECK, arrives: TOPUP_ARRIVES,
      gstLine: GST_RECEIPTS_LINE,
      // refunds of our fees (migration 142): where each went and where it's written down ({why}, {number}, {month})
      refunds: { ...REFUNDS_PAGE, limits: FEE_REFUND_LIMITS },
      // a cash-out that isn't paid straight away (migration 181): until when ({when}) and why ({why}), or that we're checking it
      cashout: CASHOUT_WAIT,
    },
    // deleting an account (pageWords.ts): what has to finish first, and what we keep
    deleteAccount: { confirm: DELETE_PAGE.confirm, waitTitle: DELETE_PAGE.waitTitle, wait: DELETE_PAGE.wait, keepTitle: DELETE_PAGE.keepTitle, keep: DELETE_PAGE.keep },
    // the states a member's address can be in (grades.ts; /api/profile checks the same)
    states: [...PROFILE_STATES],
    // buying (buyWords.ts, marketplace.ts): the bid box and its states, confirming a bid, Buy Now, offers, questions to
    // the seller, reporting a concern, a purchase and paying the seller; the consumer-rights words for each kind of
    // seller (consumerRights() and rightsLine() in listing.ts: never typed into an app)
    buy: {
      gate: BID_GATE, bid: BID_WORDS,
      confirm: { binding: CONFIRM_BID.binding, payNote: CONFIRM_BID.payNote, ack: CONFIRM_BID.ack },
      // a bid or an auto-bid (bidding.ts, migration 154): sentences with blanks ({next}, {most}, {max}, {bid}, {amount}…)
      // filled as bidHint(), bidCheck(), bidDone() and the rest fill them
      bidding: BIDDING,
      buyNow: { label: BUY_NOW.label, pay: BUY_NOW.pay, ack: BUY_NOW.ack },
      // Buy Now only, with a quantity (migration 89): the listing's box and its confirming step
      buyOnly: statics(BUY_ONLY),
      // shipping (migration 90): choosing how to get it, the address, the totals, and the seller sending a cost
      delivery: statics(DELIVERY_WORDS), ship: SHIP_WORDS, shipStates: SHIP_STATES,
      // shipping by destination, and delivery estimates in search (migration 94): where an option can deliver to, choosing
      // where you're delivering to, and a card's fixed lines
      shipDests: SHIP_DESTS, deliverTo: DELIVER_TO, cardShip: statics(CARD_SHIP),
      // problems with a trade (migration 96): cancelling one that isn't sent and its refund ({total} in confirmLead), and a
      // purchase's or a sale's dispute report: its few words, each reason (what the buyer picks, what the seller's told)
      // and how one ended
      cancel: { ...statics(CANCEL_WORDS), confirmLead: CANCEL_WORDS.confirmLead('{total}') },
      // (its form and the report itself, on their own screens in both apps: every word, a sentence's blank in braces, how much
      // each message holds, and what's wrong with one before it's sent; disputeFacts(), disputeFrom(), disputeWhen(),
      // partyName() and reasonWhy() are held by app.json)
      dispute: {
        words: { ...statics(DISPUTE_WORDS), until: DISPUTE_WORDS.until('{day}'), filedOn: DISPUTE_WORDS.filedOn('{day}'), reviewBy: DISPUTE_WORDS.reviewBy('{day}'), picture: DISPUTE_WORDS.picture('{n}'),
          noPurchase: DISPUTE_ERRORS.noPurchase, notFound: DISPUTE_ERRORS.notFound },
        limits: { reportMin: DISPUTE_LIMITS.reportMin, replyMin: DISPUTE_LIMITS.replyMin, max: DISPUTE_LIMITS.max, pictures: DISPUTE_LIMITS.pictures, pictureBytes: DISPUTE_LIMITS.pictureBytes },
        problems: { report: disputeTextProblem('', true), reply: disputeTextProblem('', false), long: disputeTextProblem('x'.repeat(DISPUTE_LIMITS.max + 1), false) },
        reasons: DISPUTE_REASONS.map(([key, label, hint, said]) => ({ key, label, hint, said })), outcomes: DISPUTE_OUTCOMES.map(([key, label, words]) => ({ key, label, words })) },
      closed: CLOSED_WORDS, offer: { title: OFFER.title, sent: OFFER.sent, send: OFFER.send },
      question: QUESTION, report: REPORT,
      purchase: { back: PURCHASE.back, changed: PURCHASE.changed, putBack: PURCHASE.putBack, gone: PURCHASE.gone, saidPaid: PURCHASE.saidPaid, iPaid: PURCHASE.iPaid, noAccount: PURCHASE.noAccount, seller: PURCHASE.seller, paid: PURCHASE.paid, rego: PURCHASE.rego },
      // a business's offer to the members watching its listing (migration 84), on the listing for a member who got it: its
      // words, the sentences with their blanks ({store}, {amount}, {day} and {city}, {what}) filled by the apps
      watchOffer: { ...statics(WATCH_OFFER), title: WATCH_OFFER.title('{store}'), off: WATCH_OFFER.off('{amount}'), ends: WATCH_OFFER.ends('{day}', '{city}'),
        askText: WATCH_OFFER.askText('{what}') },
      // a seller's Fixed Price Offer (migration 131), on the listing for a member it was sent to: its sentences with their blanks
      // ({seller}, {price}, {left}, {when}, {title}), filled by the apps as fixedOfferLines() fills them (app.json's cases)
      fixedOffer: { ...FIXED_OFFER_BUY, limits: FIXED_OFFER_LIMITS },
      // making an offer on a listing that takes them (migration 150): the buyer's words, sentences with their blanks ({price},
      // {counter}, {when}, {left}, {most}, {min}, {max}, {bid}, {title}) filled as myOfferLines() and the rest fill them
      // (app.json's cases), and why one closed by itself; a listing sold by an offer, whose price stays private; and a sale
      // the buyer and seller arrange between them, with no account to pay into
      makeOffer: { ...MAKE_OFFER, limits: OFFER_LIMITS, why: OFFER_CLOSED }, soldByOffer: SOLD_BY_OFFER,
      arrange: { lead: ARRANGE_WORDS.lead, steps: ARRANGE_WORDS.steps, warning: ARRANGE_WORDS.warning },
      // the seller told us the sale isn't going ahead (migration 142): what they say, and the buyer's answer; sentences
      // with blanks ({note}, {when}, {money}, {max}) filled as fellThroughBuyerLines() fills them (app.json's cases)
      fellThrough: { ...FELL_THROUGH_BUYER, limits: FELL_THROUGH_LIMITS },
      // how an asking price shows (migration 164; priceWays.ts): plus GST with the full price beside it, or on application;
      // sentences with their blanks ({money}, {plus}), filled as askingView() and askingText() fill them (app.json's cases)
      priceWays: { ...PRICE_WAYS },
      lot: LOT_WORDS, asking: ASKING_WORDS, enquiry: ENQUIRY_WORDS, enquiryKinds: ENQUIRY_KINDS.map(([kind, label]) => ({ kind, label })), onSale: ON_SALE, seePurchase: SEE_PURCHASE, reserveNote: MARKET_RESERVE_NOTE, safe: MARKET_SAFE_LINE, paySteps: PAY_SELLER_STEPS, payWarning: PAY_SELLER_WARNING,
      rights: { private: consumerRights('market', 'private'), business: consumerRights('market', 'business') },
      rightsLine: { private: rightsLine('market', 'private'), business: rightsLine('market', 'business') },
    },
    // feedback after a sale (feedback.ts): the ratings, the rules, what's asked for, and for how long
    feedback: {
      ratings: RATING_KEYS.map((k) => ({ key: k, label: RATINGS[k].label, tone: RATINGS[k].colour })), rules: FEEDBACK_RULES, ask: FEEDBACK_ASK,
      notRemoved: FEEDBACK_NOT_REMOVED, promise: REPORT_PROMISE, commentMax: COMMENT_MAX, changeDays: CHANGE_DAYS, days: FEEDBACK_DAYS,
    },
    // selling (listItem.ts, sellWords.ts, listingPlans.ts): List an item's steps, each category's kinds and fields, how it's
    // sold, picked up and paid for, the seller's promises, how it's shown, and the words of each step; the seller terms
    // themselves come from the API (/api/legal/seller-terms)
    sell: {
      list: statics(LIST_WORDS), plan: statics(PLAN_WORDS), relist: RELIST_WORDS, gate: LIST_GATE, done: LIST_DONE, photos: LIST_PHOTOS, page: LIST_PAGE,
      steps: LIST_STEPS.map(([key, label]) => ({ key, label })),
      saleKinds: SALE_KINDS.map(([key, label, detail]) => ({ key, label, detail })),
      // how an asking price shows, for a dealer's (migration 164): each way with its line, what it's for, and the step's words
      priceStep: { kinds: PRICE_TYPES.map((key) => ({ key, label: PRICE_STEP.kinds[key], detail: PRICE_STEP.lines[key] })), categories: PRICE_WAY_CATEGORIES, max: ASKING_MAX,
        words: Object.fromEntries(Object.entries(PRICE_STEP).filter(([, v]) => typeof v === 'string')) },
      // the kinds each sells by (saleKindsFor()): parts and accessories by auction or Buy Now only, the rest by auction or
      // with an asking price; and the most a Buy Now only listing holds (migration 89)
      kindsFor: { parts: saleKindsFor('car-parts'), other: saleKindsFor('cars') }, quantityMax: QUANTITY_MAX,
      // shipping, one of the reference site's ways (migration 90), up to ten costs, and each item's or the order's
      shipModes: LIST_WORDS.shipModes.map(([key, label]) => ({ key, label })), shipPers: LIST_WORDS.shipPers.map(([key, label]) => ({ key, label })), shipMax: SHIP_MAX,
      pickups: PICKUP.map(([key, label]) => ({ key, label })), payMethods: PAY_METHODS.map(([key, label]) => ({ key, label })), states: LIST_STATES,
      kinds: Object.fromEntries(DISCOVER_ORDER.map((c) => [c, CAT[c].kinds.map(([key, label]) => ({ key, label }))])),
      ones: Object.fromEntries(DISCOVER_ORDER.map((c) => [c, CAT[c].one])),
      // a category suggested from the title (register section 105): a kind with a picture of its own; and an example title
      // for parts and gear (titleExample())
      kindArt: KIND_ART, titleExamples: TITLE_EXAMPLES,
      fields: Object.fromEntries(DISCOVER_ORDER.map((c) => [c, appFields(c)])),
      acks: MARKET_SELLER_ACKS.map(([key, text]) => ({ key, text })), blank: BLANK_LISTING,
      // (`check`: what each says of its background check, on a road vehicle while they're on: migration 157; the money owing
      // extra is offered only when the listing's prices have it)
      packages: PACKAGE_KEYS.map((k) => ({ key: k, name: PACKAGES[k].name, does: PACKAGES[k].does, includes: INCLUDED[k], check: k === 'basic' ? BACKGROUND_PLANS.basic : BACKGROUND_PLANS.more })),
      extras: PLAN_EXTRAS.map((k) => ({ key: k, name: EXTRAS[k].name, does: EXTRAS[k].does })),
      runDaysMin: RUN_DAYS_MIN, runDaysMax: RUN_DAYS_MAX, defaultRunDays: DEFAULT_RUN_DAYS, defaultEndHour: DEFAULT_END_HOUR, subtitleMax: SUBTITLE_MAX,
      classifiedBand: CLASSIFIED_BAND, partsBand: PARTS_BAND, dayChips: RUN_DAY_CHIPS, hourChips: END_HOUR_CHIPS,
      // a listing a dealer package covers (migration 75), in the plan picker: each level's name, the line while it's this
      // listing's and while it would be ({name}, {used}, {limit}), and what's paid already (coveredLine(), held by app.json)
      covered: { levels: Object.fromEntries(DEALER_TIERS.map((t) => [t, DEALER_LEVELS[t].name])), paid: DEALER_WORDS.byPackage('{name}'),
        now: coveredLine('lite', 7, 9, true).replace('Lite', '{name}').replace('7', '{used}').replace('9', '{limit}'), then: coveredLine('lite', 7, 9, false).replace('Lite', '{name}') },
      // price tests (migration 145): the plan picker's usual price beside a member's own, and its line, sentences with
      // blanks ({amount}, {until}, {told}) filled as usualLine() and priceTestLine() fill them (app.json's cases)
      priceTest: PRICE_TEST_WORDS,
    },
    // My listings (sellWords.ts, marketplace.ts, listItem.ts): the tabs and what each status is called (its colour by the
    // theme's name), deciding on a bid or an offer, the reserve, buyers' questions, the sale, and editing a live listing
    mine: {
      // a free promotion our team gave it (migration 83): what it is ({plan}), and why ({why}) when that's said
      words: { ...statics(MY_WORDS), given: MY_WORDS.given('{plan}', ''), givenWhy: MY_WORDS.given('{plan}', '{why}') }, tabs: MY_TABS.map(([key, label, statuses]) => ({ key, label, statuses })),
      status: statusWords(MY_STATUS), statusAsking: statusWords(MY_STATUS_ASKING),
      decide: statics(DECIDE), reserve: statics(RESERVE_WORDS), questions: statics(SELLER_Q), sale: statics(SALE_WORDS),
      failedReasons: FAILED_SALE_REASONS.map(([key, label]) => ({ key, label })), paidSteps: SELLER_PAID_STEPS, relistLine: MARKET_RELIST_LINE,
      edit: EDIT_WORDS, editNote: EDIT_NOTE, editNoteAsking: EDIT_NOTE_ASKING, editNoteBuy: EDIT_NOTE_BUY, editLockDays: EDIT_LOCK_DAYS,
      editLocks: Object.fromEntries(['category', 'state', 'sale', 'run_days', 'end_hour', 'buy_now', 'kind', 'make', 'model', 'year'].map((k) => [k, editLockHint(k)])),
      // sending a Fixed Price Offer (migration 131): its sentences with their blanks, filled as fixedOfferSentLines() fills them
      fixedOffer: { ...FIXED_OFFER_SEND, limits: FIXED_OFFER_LIMITS },
      // the offers on a listing that takes them (migration 150): the seller's words, filled as sellerOfferLines() and
      // earlierOfferLine() fill them; and a sale the two arrange between them (no account the buyer pays into)
      offers: { ...SELL_OFFERS, limits: OFFER_LIMITS },
      arrange: { steps: ARRANGE_WORDS.sellerSteps, saysPaid: ARRANGE_WORDS.saysPaid, confirmPaid: ARRANGE_WORDS.confirmPaid },
      // telling us the sale has fallen through (migration 142): the seller's words and where it's up to, sentences with
      // blanks ({when}, {days}) filled as fellThroughSellerLine() and fellThroughChoices() fill them
      fellThrough: { ...FELL_THROUGH, limits: FELL_THROUGH_LIMITS },
    },
    // search (search.ts): the orders, every filter's choices and words, what each category shows (filterGroups() from
    // its usage and extras), every make's models by category (makesFor(), modelsFor()), what changing the category
    // clears and what a chip takes with it, and saving a search; the heading and the chips come with each page of results
    search: {
      keys: FILTER_KEYS, sorts: SORTS.map(([key, label]) => ({ key, label })),
      prices: FILTER_PRICES, kms: FILTER_KMS, bigKms: FILTER_BIG_KMS, bigKmCategories: BIG_KM_CATEGORIES, hours: FILTER_HOURS, ccs: FILTER_CCS,
      lengths: FILTER_LENGTHS, berths: FILTER_BERTHS, states: FILTER_STATES, stateNames: STATE_NAMES, sellers: FILTER_SELLERS, regos: FILTER_REGOS,
      trans: TRANS, fuels: FUELS, drives: DRIVES, licences: LICENCES, writeOffs: WRITE_OFFS, safetyRatings: SAFETY_RATINGS, conditions: CONDITION_FILTERS, endings: ENDINGS, yearSpan: FILTER_YEAR_SPAN,
      noCondition: NO_CONDITION, noFuel: NO_FUEL_CATEGORIES, noTrans: NO_TRANS_CATEGORIES, noWriteOff: NO_WRITE_OFF_CATEGORIES, shipFilter: SHIP_FILTER_CATEGORIES, categoryClears: CATEGORY_CLEARS, chipTakes: CHIP_TAKES,
      // Refine's Listing type (auctions or classifieds) and the orders only a vehicle has (sortsFor())
      listingTypes: LISTING_TYPES, vehicleSorts: VEHICLE_SORTS,
      categories: Object.fromEntries(CATEGORIES.map((c) => [c.key, { usage: c.usage, extras: c.extras, one: c.one }])),
      // in order (a make's models without a category run through its categories in turn)
      makes: Object.entries(MAKES).map(([make, byCat]) => ({ make, cats: Object.entries(byCat).map(([cat, models]) => ({ cat, models })) })),
      // parts and gear (migration 155): what a part suits, by the categories whose makes and models it can, or gear's and
      // boat parts' own brands (makesFor(), modelsFor(), filterMakeTitle())
      parts: Object.fromEntries(PARTS_CATEGORIES.map((c) => [c, { brands: PART_BRANDS[c] ?? [], suits: PARTS_SUIT[c] ?? [] }])),
      // what goes with a category ("Also see": a motorbike's parts and gear; alsoSee(), held by app.json's cases)
      also: GOES_WITH_LEAD, goesWith: Object.fromEntries(Object.entries(GOES_WITH).map(([k, list]) => [k, list.map((c) => ({ key: c, label: CAT[c].label }))])),
      words: statics(FILTER_WORDS), save: SAVE_SEARCH,
      // near a suburb or postcode (migration 123; places.ts): the distances, the one used when none is chosen, "Nearest
      // first", and the words (each line with its blank: {pc}, {km}); nearLine(), placeLine() and distanceLine() are held
      // by app.json's cases
      near: { within: NEAR_WITHIN, default: NEAR_DEFAULT, sort: NEAR_SORT[0], words: NEAR_WORDS, me: NEAR_ME },
      // each state's districts, A to Z (migration 127; districts.ts): its council areas, Refine's District; filterDistricts() is
      // held by app.json's cases
      districts: DISTRICTS,
    },
    // the screen a build older than the API's minVersion shows (appConfig.ts), and where its button goes without a store link
    update: { ...UPDATE_WORDS, fallback: STORE_FALLBACK },
    // when the apps can't reach Tyrebiter (appStatus.ts; docs/legal-basis.md section 59): the banner's own words, the
    // status page's (how it says Tyrebiter's going, where a post's up to, that it may not be working) and how often they
    // look; appBanner(), statusPageFor(), serverNow(), readHealth(), appReach() and troubled() are held by app.json
    status: {
      ...APP_STATUS, staleState: STATUS_SITE.staleState, pageStates: PAGE_STATES,
      postStatuses: Object.fromEntries(Object.entries(POST_STATUSES).map(([kind, list]) => [kind, list.map(([key, label]) => ({ key, label }))])),
      times: { ...APP_STATUS_TIMES }, staleMinutes: STATUS_SITE_TIMES.staleMinutes,
    },
    // keeping on when an answer doesn't come (steady.ts, build 24): how often something's asked for again, what a press is
    // called, and what's said; its rules are held by app.json's noAnswer, waitBefore, pressSaid, oldBy, fromLine and appTop
    steady: {
      header: STEADY.header, presses: STEADY.presses, enough: STEADY.enough, same: STEADY.same, old: STEADY.old, press: STEADY.tries.press, reads: STEADY.app.reads,
      copy: STEADY.app.copy, known: STEADY.app.known, keep: STEADY.app.keep,
      unsure: TROUBLE.unsure, bidIn: TROUBLE.bidIn, bidOut: TROUBLE.bidOut,
      // beside paying by card while Stripe isn't answering us (outside.ts): the way to pay without it
      topUp: OUTSIDE_TROUBLE.topUp,
    },
    // live prices (livePrices.ts, build 25): how long an answer's waited for, how often it's asked again, and which listings a list
    // follows; the rules are held by app.json's toFollow, liveAddress, askAgainIn, lookAgainIn, lookAsWell, bidsNow, inFront and ourClock
    live: { most: LIVE.most, wait: LIVE.wait, gap: LIVE.gap, near: LIVE.near, close: LIVE.close, else: LIVE.else, again: LIVE.again, soon: LIVE.soon },
    // stores (pageWords.ts, stores.ts): the list and a store's page; the lines with a name or a number in them are the
    // apps' own, held by app.json (storeMeta(), storeRecord(), storePlace(), STORE_PAGE's sentences, storeSearch())
    stores: { list: statics(STORES_PAGE), page: statics(STORE_PAGE), searchFrom: STORE_SEARCH_FROM, promoSeconds: STORE_PROMO_SECONDS,
      // a store's opening hours, a day a line (migration 79; enquiries.ts HOURS_DAYS, hoursLine() held by app.json)
      days: HOURS_DAYS.map(([key, label]) => ({ key, label })),
      // its dealer services (migration 107; dealerServices.ts): the six in the reference site's order, the tiles' words (each
      // sentence with its blank, {about}), and the rule a link is kept by (the database's), held by app.json's serviceTiles
      services: {
        kinds: DEALER_SERVICES.map(({ key, name, about }) => ({ key, name, about })),
        title: SERVICE_WORDS.title, view: SERVICE_WORDS.view, ask: SERVICE_WORDS.ask('{about}'), askText: SERVICE_WORDS.askText('{about}'),
        askThem: SERVICE_WORDS.askThem, licence: SERVICE_WORDS.licence, warranty: SERVICE_WORDS.warranty, link: SERVICE_LINK.source.replace(/\\\//g, '/'), linkMax: SERVICE_LINK_MAX, licenceRule: REPAIR_LICENCE.source.replace(/\\\//g, '/'), licenceMax: REPAIR_LICENCE_MAX,
      },
      // the makes it's an authorised dealer for (migration 111; dealerMakes.ts): what each can be for, in the marketplace's
      // order and as a sentence says it; the line itself is held by app.json's storeAuthorised
      makeCategories: [...MAKE_CATEGORIES], makeKinds: MAKE_KINDS },
    // a business's pin on the map (migration 166; storeMap.ts), on its page and its listings: the words (each with its
    // blank), which step it opens on, and a picture's size in points
    map: { words: { ...Object.fromEntries(Object.entries(MAP_WORDS).filter(([, v]) => typeof v === 'string')), alt: MAP_WORDS.alt('{name}'), elsewhere: MAP_WORDS.elsewhere('{where}') },
      steps: MAP_WORDS.steps, start: MAP_START, width: MAP_PICTURE.width, height: MAP_PICTURE.height },
    // compare (compare.ts, compareRows.ts, pageWords.ts): up to four listings side by side, the rows the apps write
    // their own way (marketCompareRows(), held by app.json), every category's name and each kind of seller
    compare: {
      ...statics(COMPARE_WORDS), page: COMPARE_PAGE, max: COMPARE_MAX, sellerTypes: SELLER_TYPE,
      categories: Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])),
    },
    // the legal documents' pages and Help's (pageWords.ts): their own words, never the documents (the API serves those,
    // filled with the live fees). A line with the document's version in it comes as it reads without one ("plain") and
    // with one ("version", its {version} the document's own); the apps' lines are held by app.json. The API terms
    // (migration 140) are for businesses' developers, on the website only: the apps show the four members read
    legal: {
      pages: Object.fromEntries(Object.entries(LEGAL_PAGES).filter(([doc]) => APP_LEGAL.includes(doc)).map(([doc, p]) => [doc, {
        path: p.path, title: p.title, eyebrow: p.eyebrow, heading: p.heading, links: p.links,
        lede: { plain: p.lede(null), version: p.lede(VERSION) },
        notice: p.notice ? { plain: p.notice(null), version: p.notice(VERSION) } : null,
      }])),
      help: { ...statics(HELP_PAGE), tiles: HELP_TILES },
    },
    // finance and insurance (pageWords.ts, finance.ts, partners.ts): the pages' words, the listing's box, the comparison
    // rate warning and the referrer notes word for word (never retyped: they're the law's), the insurers' features, the
    // calculator's choices, and "Ask them to call me"; the sentences and sums the apps write their own way (loan(),
    // consentText(), the partners' lines, the links), held by app.json
    finance: {
      page: statics(FINANCE_PAGE), insurance: statics(INSURANCE_PAGE), box: statics(FINANCE_BOX), lead: statics(LEAD_WORDS),
      warning: COMPARISON_WARNING, referrer: { finance: REFERRER_NOTE.finance, insurance: REFERRER_NOTE.insurance },
      features: INSURANCE_FEATURES.map(([key, label]) => ({ key, label })),
      terms: FINANCE_TERMS, balloons: FINANCE_BALLOONS, freqs: FINANCE_FREQS, periods: PERIODS, freqLabel: FREQ_LABEL, kindNoun: KIND_NOUN,
    },
    // ads in the apps (migration 121; adOptions.ts and ads.ts; register section 69): the label on each ad, its options
    // ("About this ad": why it's there, with `aimed`'s blank {what}, and reporting it), the reasons someone can give and
    // the longest note, every size, each spot's sizes with the narrowest space each is used in (boxFor()), a native ad's
    // picture and logo, and the settings' defaults (adSettings()); adFor(), feedAdSlots(), adWhy(), boxFor(), the pages'
    // contexts and a view's body are held by app.json
    ads: {
      label: { paid: AD_LABEL.paid, ours: AD_LABEL.ours }, options: AD_OPTIONS,
      reasons: AD_REPORT_REASONS.map(([key, label]) => ({ key, label })), noteMax: AD_REPORT_NOTE_MAX,
      sizes: Object.fromEntries(Object.entries(AD_SIZES).map(([k, v]) => [k, { w: v.w, h: v.h }])),
      boxes: Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, AD_SPOTS[k].boxes.map(([size, from]) => ({ size, from }))])),
      also: Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, AD_SPOTS[k].also ?? []])),
      native: { picture: NATIVE_SIZE, logo: NATIVE_LOGO }, defaults: { spots: AD_DEFAULTS.spots },
      // what "Why you're seeing it" names: every category and state (adAimWhat())
      names: { cats: Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])), states: STATE_NAMES },
      // migration 149: the switch for ads based on what they look at (Recently viewed), which a business's Dealer Ads
      // follows (its options say why it's theirs: AD_OPTIONS' near, place and looked)
      switch: ADS_SWITCH,
    },
    // Recently viewed (migration 122; recentWords.ts; register section 70): the page's words (`keep` with its blanks {max}
    // and {days}, the API's own numbers filling them), the home row's and how many it shows
    recent: { limits: RECENT_LIMITS, page: RECENT_PAGE, lookAgain: LOOK_AGAIN },
    // saved searches that say how many listings are new (migration 153; savedSearches.ts; register section 102): Discover's row,
    // the count beside each and its results' line (sentences with their blank {count}), and the tag on a new one's card;
    // newCount(), newLine(), isNew(), savedFirst() and savedParams() are held by app.json's cases
    saved: { limits: SAVED_SEARCH_LIMITS, words: SAVED_SEARCHES },
    // what can be done from an alert itself (migration 174; alertActs.ts; register section 128): the buttons each has, by
    // its act's name, and what's said when an answer typed in one didn't go (alertFailed(), held by app.json's cases)
    acts: { buttons: ALERT_BUTTONS, said: ALERT_SAID },
    // Siri on the iPhone and iPad (glanceWords.ts): its part of the Alerts page and what it answers, its sentences with their
    // blanks (the kit's Spoken.swift fills them). What a member says to it is written out in the app's own code
    // (Siri.swift), since Apple reads it from there as it's built; unit alertacts holds the two together
    siri: { page: SIRI.page, asks: SIRI.asks, bids: SIRI.bids, closing: SIRI.closing, listings: SIRI.listings, it: SIRI.it, itOnly: SIRI.itOnly, closes: SIRI.closes, when: SIRI.when, logIn: SIRI.logIn, offline: SIRI.offline },
    // what's under the Android app's icon when it's held (glanceWords.ts): each opens a screen the app already has
    shortcuts: APP_SHORTCUTS,
    // Listings you might like (migration 134; suggestWords.ts; register section 83): Discover's row (how many it asks for,
    // its heading, what they're picked from, and the way to their switch) and the switch on Recently viewed
    suggest: { limits: SUGGEST_LIMITS, row: SUGGESTIONS, switch: SUGGEST_SWITCH },
    // saved cards (src/lib/savedCards.ts, migration 132): the Saved cards screen, paying with one (Face ID's or the phone's
    // own question first), the brands' names; sentences with blanks ({card}, {exp}, {max}, {amount}) as fillCard() fills them
    cards: { limits: SAVED_CARD_LIMITS, brands: CARD_BRANDS, page: SAVED_CARDS_PAGE, pay: PAY_CARD },
    // shipping templates (src/lib/shipTemplates.ts, migrations 92 to 94): the screen's words and List an item's Shipping
    // step's, a sentence's blank in braces; those that count, by how many; the delivery times, handling times and
    // cut-offs a seller chooses from; a new one as it starts. What's wrong with one is the API's to say, in the website's
    // words; templateLines(), timeRows() and the counting sentences are held by app.json's cases
    templates: {
      limits: { max: TEMPLATE_MAX, name: TEMPLATE_NAME_MAX, combine: COMBINE_MAX },
      times: SHIP_TIMES.map(([key, label]) => ({ key, label })), handling: HANDLING_DAYS.map(([days, label]) => ({ key: String(days), label })),
      cutoffs: CUTOFFS.map(([key, label]) => ({ key, label })), blank: BLANK_TEMPLATE,
      words: { ...statics(TEMPLATES_PAGE), useTitle: TEMPLATES_PAGE.useTitle('{name}'), onOther: TEMPLATES_PAGE.onOther('{name}'), pickOn: TEMPLATES_PAGE.pickOn('{name}'),
        perItem: TEMPLATES_PAGE.perLine('item'), perOrder: TEMPLATES_PAGE.perLine('order') },
      counts: {
        on: counted(TEMPLATES_PAGE.on), removeAsk: counted(TEMPLATES_PAGE.removeAsk), deleted: counted(TEMPLATES_PAGE.deleted), useGo: counted(TEMPLATES_PAGE.useGo),
        // saved (or put on), then those that kept their own: the second follows the first
        saved: counted((n) => TEMPLATES_PAGE.saved(n, 0)), savedKept: counted((n) => TEMPLATES_PAGE.saved(0, n).slice(TEMPLATES_PAGE.saved(0, 0).length)),
        used: counted((n) => TEMPLATES_PAGE.used(n, 0)), usedKept: counted((n) => TEMPLATES_PAGE.used(0, n).slice(TEMPLATES_PAGE.used(0, 0).length)),
      },
    },
    // monthly invoicing (src/lib/billing.ts, migration 82), for a business that's invoiced: its name in My Tyrebiter's menu
    // (it's kept on the website, as the reference site's is), and paying a listing fee on the account, sentences with their
    // blanks ({due}, {room}, {number}); accountPay's cases in app.json
    invoicing: {
      title: INVOICING_PAGE.title, menu: ACCOUNT_MENU,
      pay: { ...statics(ACCOUNT_PAY), go: ACCOUNT_PAY.go(49, false).replace('$49', '{due}'), goLive: ACCOUNT_PAY.go(49, true).replace('$49', '{due}'),
        full: ACCOUNT_PAY.full(49).replace('$49', '{room}'), edit: ACCOUNT_PAY.edit(49).replace('$49', '{due}'), onInvoice: ACCOUNT_PAY.onInvoice('{number}') },
    },
    // AutoPay (src/lib/autopay.ts, migration 133): the balance's line and where it's managed (the website, as the reference
    // site's), and the plan picker's note while it can take the balance below zero; sentences with blanks ({card}, {total},
    // {day}) as fillCard() fills them
    autopay: { limits: AUTOPAY_LIMITS, balance: AUTOPAY_BALANCE, pay: PAY_AUTOPAY },
    // search by photo (src/lib/photoSearchWords.ts, register section 82): the button, the sheet, the results' line (its
    // {now} filled by the API) and what the API says, and the longest side a photo is redrawn to before it's sent
    photo: { limits: PHOTO_LIMITS, words: PHOTO_SEARCH, said: PHOTO_SAID },
    // live chat (src/lib/chatWords.ts, migration 137): how often a chat that's open asks what's new and its limits, the
    // buyer's words (sentences with blanks {store}, {title}, {n} as fillChat() fills them), why someone can't start one
    // and what's wrong when they report one; chatClean(), chatProblem(), chatWhen(), chatFrom(), chatEndedLine() and
    // chatLastLine() are held by app.json; the buyer's side of the functions' own sentences, with their blanks, as
    // `lines` (so the apps never retype them)
    // a message that reads like a known scam (migration 186): what's under it for whoever it was written to, each thing it can read like in the order
    // that matters; scamLines() is the kits', held by app.json's cases
    scam: { head: SCAM_WORDS.head, report: SCAM_WORDS.report, fine: SCAM_WORDS.fine, reported: SCAM_WORDS.reported, saidFine: SCAM_WORDS.saidFine, why: SCAM_WORDS.why, advice: SCAM_WORDS.advice,
      signs: Object.entries(SCAM_SIGNS).map(([key, line]) => ({ key, line })) },
    chat: {
      limits: CHAT_LIMITS, words: CHAT_WORDS, why: CHAT_WHY, reasons: CHAT_REPORT_REASONS.map(([key, label]) => ({ key, label })),
      lines: {
        empty: chatProblem(''), tooLong: chatProblem('x'.repeat(CHAT_LIMITS.message + 1)),
        fromTeam: chatFrom({ from: 'team', name: '{name}' }, 'buyer', '{store}', null),
        endedYou: chatEndedLine('buyer', 'buyer', '{store}', null), endedStore: chatEndedLine('team', 'buyer', '{store}', null),
        endedStaff: chatEndedLine('staff', 'buyer', '{store}', null), endedIdle: chatEndedLine('idle', 'buyer', '{store}', null),
        ended: chatEndedLine(null, 'buyer', '{store}', null),
        // a business's own side of one, for its team's watches
        yourTeam: chatFrom({ from: 'team' }, 'team', '', null), aMember: chatFrom({ from: 'buyer' }, 'team', '', null),
        endedBuyer: chatEndedLine('buyer', 'team', '', '{buyer}'), endedTeam: chatEndedLine('team', 'team', '', null),
        sharedTeam: chatLastLine({ last: { from: 'note', name: null, body: '', kind: 'shared' } }, 'team', '', '{buyer}'),
      },
    },
    // a vehicle's background check (src/lib/background.ts, migration 157): what buyers read on a listing and a purchase, its
    // seller's side, what Start a listing asks for (the API checks it), and what's said beside an offer; sentences with
    // their blanks in braces, put together as backgroundRows(), backgroundFoot(), backgroundBrief(), sellerBackgroundLines()
    // and sellerCheck() do it (held by app.json)
    background: { ...BACKGROUND, brief: BACKGROUND_BRIEF, seller: BACKGROUND_SELLER, sale: BACKGROUND_SALE,
      identity: { plate: IDENTITY.plate, plateHint: IDENTITY.plateHint, plateState: IDENTITY.plateState, vin: IDENTITY.vin, vinHint: IDENTITY.vinHint }, offer: { buyer: BACKGROUND_OFFER.buyer, accept: BACKGROUND_OFFER.accept, seller: BACKGROUND_OFFER.seller, last: BACKGROUND_OFFER.last, checking: BACKGROUND_OFFER.checking },
      places: Object.fromEntries(LIST_STATES.map((k) => [k, recordPlace(k)])), categories: ROAD_VEHICLES, pays: BACKGROUND_PAYS },
    // what's bought on its own (src/lib/services.ts, migration 159): how it's paid for
    services: { names: SERVICE_NAMES, ...SERVICE_PAY },
    // couriers (src/lib/courier.ts, migration 162): the parcel, an estimate, booking one, their bookings, and on a sale
    courier: { parcel: PARCEL_WORDS, problems: PARCEL_PROBLEMS, limits: { ...PARCEL_LIMITS, contents: COURIER_LIMITS.contents, note: COURIER_LIMITS.note }, estimate: ESTIMATE_WORDS, form: COURIER_FORM, never: COURIER_NEVER,
      help: COURIER_HELP.map(([key, label]) => ({ key, label })), page: COURIER_PAGE, sale: COURIER_SALE, wrong: COURIER_PROBLEMS,
      places: COURIER_PLACES.map((p) => ({ state: p.state, city: p.city.suburb, region: p.region?.suburb ?? null })) },
    // before you buy (src/lib/beforeYouBuy.ts and vehicleReport.ts, migration 160): the rows under a listing's check, the
    // inspections and mechanics screens, and the reports a member's bought (one's bought on the website; the API sends each
    // in words)
    beforeYouBuy: { rows: BEFORE_YOU_BUY, inspections: INSPECTIONS_PAGE, mechanics: MECHANICS_PAGE, card: PARTNER_CARD, note: REFERRER_NOTE.booking, mechanicNote: REFERRER_NOTE.mechanic, features: INSPECTION_FEATURES.map(([key, label]) => ({ key, label })),
      waitSeconds: REPORT_LIMITS.waitSeconds, reports: Object.fromEntries(['title', 'mine', 'mineLede', 'empty', 'emptyGo', 'waiting', 'slow', 'failed', 'status', 'pdf', 'certificate', 'invoice', 'listing', 'notFound'].map((k) => [k, REPORT_PAGE[k]])) },
    // Value my car (src/lib/carValue.ts, migration 161): the page's sentences with their blanks in braces, put together as
    // valueView() and plateView() do it (held by app.json), the kinds it prices and which have kilometres, and its limits
    value: { page: { ...Object.fromEntries(Object.entries(VALUE_PAGE).filter(([, v]) => typeof v === 'string')), yours: SELL_PAGE.value }, moved: VALUE_PAGE.moved, more: VALUE_PAGE.moreList, less: VALUE_PAGE.lessList,
      kinds: VALUE_CATEGORIES.map((k) => ({ key: k, label: VALUE_PAGE.kinds[k], km: valueHasKm(k), title: `${valueTitle(k)} ${VALUE_PAGE.worth}` })),
      plate: VALUE_PLATE, notes: plateNotes(), limits: { ...VALUE_LIMITS, least: PRICE_GUIDE_LIMITS.least, yearsNear: PRICE_GUIDE_LIMITS.yearsNear, yearsWide: PRICE_GUIDE_LIMITS.yearsWide } },
    // a car's safety and fuel ratings (src/lib/carRatings.ts, migration 158): sentences with their blanks in braces, put together
    // as ratingsView() does it (held by app.json), and what each size of car is called
    carRatings: { ...CAR_RATINGS, groups: RATING_GROUPS },
    // new, a demonstrator or used (src/lib/newOrUsed.ts, migration 168): the row's name on a listing, and each in a word
    condition: { label: CONDITION_WORDS.label, words: Object.fromEntries(CONDITIONS) },
    // Reviews & advice (src/lib/articles.ts, migration 168): its sections in order, what advice is gathered under, the pages'
    // sentences with their blanks in braces, what a piece without a picture shows, and how many words a minute people read
    reading: { sections: ARTICLE_SECTIONS.map((s) => ({ ...s, topics: (ARTICLE_TOPICS[s.key] ?? []).map(([key, name]) => ({ key, name })) })), page: READING_PAGE, article: ARTICLE_PAGE, about: ARTICLES_ABOUT,
      art: ARTICLE_ART.map(([drawing, colour]) => ({ drawing, colour })), pace: READ_PACE },
    // the New Car Showroom (src/lib/newCars.ts, migration 168): its sentences, and each thing a version of a model can say
    showroom: { page: SHOWROOM_PAGE, facts: VERSION_FACTS.map(([key, label, say]) => ({ key, label, say })) },
    // help writing a listing (src/lib/describe.ts and priceGuide.ts, register section 92): the description panel's words,
    // what the API says, its limits and what can be picked, by group, with the categories each is for (describeTagsFor(),
    // held by app.json's describeTags); the price guide's sentences with their blanks ({n}, {low}, {mid}, {high}, {sold},
    // {closed}, {start}, {near}, {wide}, {money}), filled as priceGuideView() fills them (app.json's priceGuideView)
    listHelp: {
      describe: { words: DESCRIBE_WORDS, said: DESCRIBE_SAID, limits: DESCRIBE_LIMITS, groups: describeGroups() },
      guide: { words: Object.fromEntries(Object.entries(PRICE_GUIDE).filter(([, v]) => typeof v === 'string')), how: PRICE_GUIDE.how, moved: PRICE_GUIDE.moved, use: PRICE_GUIDE.use, limits: PRICE_GUIDE_LIMITS },
    },
  },
};

// Value my car (migration 161): what's asked for in an address, what car_value() answers, and what a number plate's worth
const VALUE_ASKS = [{ make: 'Toyota', model: 'HiLux', year: '2018', km: '84000' }, { make: 'toyota', model: 'corolla', year: '2025', for: 'buying' }, { cat: 'motorbikes', make: 'Honda', model: 'CB650R', year: '2020', km: '12,500 km' },
  { cat: 'caravans', make: 'Jayco', model: 'Journey', year: '2016', km: '84000' }, {}, { cat: 'aircraft', make: 'Toyota' }, { make: 'Toyota', model: 'CB650R', year: '2018' }, { make: 'Nobody', model: 'HiLux', year: '1950', km: '12345678' },
  { make: 'Volkswagen', model: 'transporter', year: '2028', km: '0', for: 'selling' }, { make: 'Volkswagen', model: 'AMAROK', year: '2027', km: '007' }, { cat: 'boats', make: 'Quintrex', year: 'x' }];
const VALUE_ANSWERS = [{ why: null, how: 'near', found: 23, moved: 'both', sold: { n: 23, low: 38000, mid: 42000, high: 46000 }, for_sale: { n: 14, low: 41000, high: 49000 } },
  { why: null, how: 'near', found: 5, moved: null, sold: { n: 5, low: 8600, mid: 9100, high: 9100 }, for_sale: null }, { why: null, how: 'model', found: 1234, moved: 'year', sold: { n: 1234, low: 950, mid: 1100, high: 1300 }, for_sale: null },
  { why: null, how: 'model', found: 6, moved: 'both', sold: { n: 6, low: 38000, mid: 42000, high: 46000 }, for_sale: null }, { why: null, how: 'model', found: 3, moved: null, sold: null, for_sale: { n: 5, low: 41000, high: 49000 } },
  { why: null, how: 'model', found: 1, moved: 'both', sold: null, for_sale: null }, { why: null, how: 'model', found: 0, sold: null, for_sale: null }];
const PLATE_ANSWERS = [{ id: 'a', at: '2026-12-12T02:00:00Z', km: 84000, make: 'Toyota', model: 'HiLux', variant: 'SR5', year: 2018, low: 38000, mid: 42000, high: 46000 },
  { id: 'b', at: '2026-12-12T15:30:00Z', km: null, again: true, make: 'Mazda', model: 'CX-5', variant: null, year: null, low: 9500, mid: 9500, high: 9900 }];

// a car's ratings (migration 158): what lot_ratings() answers
const RATED = { name: 'Toyota Corolla', series: null, from: 2007, to: 2013, overall: null, driver: 2, others: 3, avoid: 3, group: 'Small', pick: false };
const RATED_CAR = (models, year = 2010, model = 'Corolla') => ({ safety: { edition: 2021, year, model, models } });
const FUEL = { litres: [7.1, 8.3], co2: [186, 218], grade: 'diesel', price: 1.95, km_year: 15000, cost: [2080, 2430] };
const RATING_DOCS = [null, {}, RATED_CAR([RATED]), RATED_CAR([RATED, { ...RATED, from: 2012, to: 2019, driver: 3 }], 2013), RATED_CAR([{ ...RATED, from: 2002 }, { ...RATED, from: 2007, others: 4, pick: true }], 2007),
  RATED_CAR([{ ...RATED, pick: true, driver: 5, others: 5, avoid: 5, group: 'SUV - Medium' }]), RATED_CAR([{ ...RATED, overall: 4 }]), RATED_CAR([{ ...RATED, overall: 4, driver: null, avoid: null, group: null }]),
  RATED_CAR([{ ...RATED, avoid: 4, group: null }]), RATED_CAR([{ ...RATED, avoid: 4, group: 'Something else' }]), RATED_CAR([{ ...RATED, name: 'Holden Commodore', series: 'VY/VZ' }, { ...RATED, name: 'Holden Commodore', series: 'VE', from: 2006 }], 2006, null), RATED_CAR([{ ...RATED, name: 'Ford Falcon', series: 'FG/FG-X' }, { ...RATED, name: 'Ford Falcon ute', series: null }], 2010, 'Falcon'),
  RATED_CAR([{ ...RATED, name: 'Holden Commodore', series: 'VY/VZ' }, { ...RATED, name: 'Holden Commodore', series: 'VE', from: 2006, driver: 4 }], 2006, null), RATED_CAR([], 2021, 'Model 3'), RATED_CAR([], 1993), RATED_CAR([], 1992),
  { fuel: FUEL }, { ...RATED_CAR([RATED]), fuel: { litres: [7.6, 7.6], co2: [180, 180] } }, { ...RATED_CAR([], 1985), fuel: { litres: [7, 7], cost: [1950, 1950], price: 1.859, km_year: 15000 } },
  { fuel: { kwh: [14.9, 16.2], range: [491, 602], cost: [670, 730], price: 0.3, km_year: 15000 } }, { fuel: { litres: [1.7, 1.7], kwh: [20.4, 20.4], co2: [39, 39], range: [55, 55] } }, { fuel: { co2: [180, 180] } }];

// who books an inspection or a mechanic (migration 160), as GET /api/partners sends them
const booking = (slug, kind, o = {}) => ({ id: `00000000-0000-4000-8000-0000000000${slug.length}0`, kind, slug, name: slug, active: true, referral_url: 'https://example.com/book', price_from: null, states: [], categories: [], features: {}, sort: 0, ...o });
const BOOKING_PARTNERS = [booking('everywhere', 'inspection', { price_from: 289, turnaround: 'Within 24 hours', features: { checks: '200 points', drive: 'Where it can be', photos: 'Yes', paint: '', other: 'Not one of ours' } }), booking('two-states', 'inspection', { states: ['QLD', 'NSW'], categories: ['cars', 'caravans'], price_from: 199.5 }), booking('one-state', 'mechanic', { states: ['VIC'] }),
  booking('all-eight', 'mechanic', { states: ['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'], price_from: 0 }), booking('three', 'inspection', { states: ['WA', 'NT', 'ACT'], categories: ['trucks'] }), booking('switched-off', 'inspection', { active: false }), booking('nowhere-to-book', 'mechanic', { referral_url: null }), booking('a-lender', 'finance')];

// background checks (migration 157): what lot_background() and seller_background() answer
const BG_NOW = '2026-12-28T02:00:00Z';
const BG_DONE = { state: 'done', at: '2026-12-28T01:12:00Z', owing_at: '2026-12-28T01:12:00Z', vin_end: '123456', stolen: false, written_off: 'none', written_state: null, written_on: null, registered: 'registered',
  rego_state: 'QLD', rego_until: '2027-03-14', owing: false, owing_waiting: false };
const BG_DOCS = [BG_DONE, { ...BG_DONE, owing: null, owing_at: null }, { ...BG_DONE, owing: null, owing_at: null, owing_waiting: true }, { ...BG_DONE, owing: true, owing_at: '2026-12-30T22:00:00Z' },
  { ...BG_DONE, stolen: true, registered: 'suspended', rego_until: null }, { ...BG_DONE, stolen: true, written_off: 'repairable', owing: null, owing_at: null }, { ...BG_DONE, written_off: 'repairable', written_state: 'VIC', written_on: '2021-03-09', registered: 'unregistered', rego_state: null, rego_until: null },
  { ...BG_DONE, written_off: 'statutory', written_state: 'NT' }, { ...BG_DONE, written_off: 'inspected', written_on: '2019-11-30' }, { ...BG_DONE, written_off: 'other', rego_state: 'ACT', rego_until: null },
  { ...BG_DONE, stolen: null, written_off: null, registered: null, vin_end: null, rego_state: null }, { ...BG_DONE, rego_state: null }, { state: 'waiting' }, { state: 'failed' }, { state: 'unmatched' },
  { state: 'none', need: 'plate' }, { state: 'none', need: 'vin' }, { state: 'none', need: 'check' }, { state: 'none', need: null }, { state: 'old', at: '2026-09-20T01:12:00Z' }, { ...BG_DONE, recheck: true }];
const BG_MINE = { ...BG_DONE, plate: 'ABC12D', plate_state: 'QLD', vin: null, is: null, holders: null, says_registered: true, can_edit: true, owing_price: null, checking: false, open: true, check_price: 6.6 };
const BG_SELLER = [BG_MINE, { ...BG_MINE, owing: null, owing_at: null, owing_price: 3.3 }, { ...BG_MINE, owing: null, owing_at: null, owing_waiting: true, owing_price: 3.3, checking: true },
  { ...BG_MINE, owing: true, holders: ['Sample Finance Pty Ltd'] }, { ...BG_MINE, owing: true, holders: ['A Bank', 'B Bank', 'C Finance'] }, { ...BG_MINE, owing: true, holders: null },
  { ...BG_MINE, stolen: true }, { ...BG_MINE, stolen: true, owing: null, owing_at: null, owing_price: 3.3 }, { ...BG_MINE, registered: 'suspended', rego_until: null }, { ...BG_MINE, written_off: 'repairable', registered: 'unregistered' }, { ...BG_MINE, registered: 'unregistered', can_edit: false },
  { ...BG_MINE, registered: 'unregistered', says_registered: false, owing: null }, { ...BG_MINE, open: false }, { ...BG_MINE, state: 'unmatched', is: 'a 2009 Holden Commodore' }, { ...BG_MINE, state: 'unmatched', can_edit: false },
  { ...BG_MINE, state: 'unmatched', plate: null, plate_state: null, vin: 'JM0KE1072A0123456' }, { ...BG_MINE, state: 'none', need: 'vin', plate: null }, { ...BG_MINE, state: 'none', need: 'plate', can_edit: false },
  { ...BG_MINE, state: 'waiting', checking: true }, { ...BG_MINE, state: 'failed' }, { ...BG_MINE, state: 'none', need: 'check' }, { ...BG_MINE, state: 'none', need: 'check', check_price: null }, { ...BG_MINE, state: 'old', at: '2026-09-20T01:12:00Z' },
  { ...BG_MINE, open: false, check_price: null }];

// ads in the apps (migration 121): the banners /api/ads might give, in two lists (one with a spot a business has to
// itself by the day, one with only views shared and ours), for adFor()'s cases
const AD_NOW = Date.parse('2026-12-23T02:00:00Z');
const adImgs = (...sizes) => Object.fromEntries(sizes.map((z, i) => [z, `banners/0d0e0f00-1111-4222-8333-4444555${String(i).padStart(5, '0')}.png`]));
const adBanner = (o) => ({ alt: 'An ad', external: true, starts_at: '2026-12-20T09:00:00+10:00', ends_at: null, ...o });
const adSeven = ['300x250', '728x90', '970x250'];
const AD_BANNERS = [
  adBanner({ id: 1, kind: 'ours', spots: ['home', 'search', 'lot', 'watch'], images: adImgs(...adSeven), external: false }),
  adBanner({ id: 2, kind: 'ours', spots: ['search'], images: adImgs('300x250', '728x90'), starts_at: '2026-12-24T00:00:00+10:00' }),
  adBanner({ id: 4, kind: 'paid', spots: ['search', 'lot'], images: adImgs('300x250', '728x90'), buy: 'views', weight: 3, aim: { max: 50000, min: 10000, cats: ['cars'], states: ['QLD'] } }),
  adBanner({ id: 5, kind: 'paid', spots: ['search', 'lot', 'watch'], images: adImgs('300x250', '728x90'), buy: 'views', weight: 1, aim: { max: null, min: null, cats: [], states: [] } }),
  adBanner({ id: 6, kind: 'paid', spots: ['native'], images: adImgs('702x367', '200x200'), buy: 'views', weight: 2, aim: { max: null, min: null, cats: ['boats'], states: [] },
    native: { cta: 'Get a quote', body: 'Ready to tow away from our Brisbane yard.', name: 'Bayside Boats', headline: 'Summer sale on trailer boats' } }),
  adBanner({ id: 7, kind: 'ours', spots: ['native'], images: adImgs('702x367', '200x200') }),
  adBanner({ id: 8, kind: 'paid', spots: ['lot'], images: adImgs('300x250', '728x90'), buy: 'week', ends_at: '2026-12-22T00:00:00+10:00' }),
  adBanner({ id: 9, kind: 'paid', spots: ['watch'], images: adImgs('300x250', '728x90'), buy: 'views', weight: 0, aim: { max: null, min: null, cats: [], states: [] } }),
  adBanner({ id: 10, kind: 'ours', spots: ['native'], images: adImgs('702x367', '200x200'),
    native: { cta: 'Start a listing', body: 'List your boat with us today.', name: 'Tyrebiter', headline: 'Sell it here' } }),
  adBanner({ id: 11, kind: 'paid', spots: ['watch'], images: adImgs('300x250') }),
];
const AD_OWNED = [...AD_BANNERS, adBanner({ id: 3, kind: 'paid', spots: ['search', 'home'], images: adImgs(...adSeven), buy: 'day' })];
// migration 149: a business's Dealer Ads (each with its campaign and audience: postcodes, or the members who looked at
// its listings), beside the rest, for what a member's own audience and a search near a postcode show
const noAim = { max: null, min: null, cats: [], states: [] };
const AD_BOOST = [...AD_BANNERS,
  adBanner({ id: 41, kind: 'paid', spots: ['home', 'search'], images: adImgs(...adSeven), buy: 'views', weight: 9, campaign: 41, aim: { ...noAim, who: true, pcs: ['4350', '4352'] } }),
  adBanner({ id: 42, kind: 'paid', spots: ['search'], images: adImgs('300x250', '728x90'), buy: 'views', weight: 9, campaign: 42, aim: { ...noAim, cats: ['cars'], who: true, pcs: [] } }),
  adBanner({ id: 43, kind: 'paid', spots: ['native'], images: adImgs('702x367', '200x200'), buy: 'views', weight: 9, campaign: 43, aim: { ...noAim, who: true, pcs: ['4000'] },
    native: { cta: 'See the range', body: 'Utes ready to drive away this week.', name: 'Boost Motors', headline: 'Utes in Toowoomba' } }),
];
const AD_CONTEXTS = [{}, { cat: 'cars', state: 'QLD', min: 20000, max: 30000 }, { cat: 'cars', state: 'qld' }, { cat: 'boats', state: 'NSW', min: null, max: 8000 },
  { cat: 'cars', state: 'NSW', min: 60000, max: null }, { cat: 'trucks' }, { cat: 'cars', state: 'QLD', pc: '4350' }, { pc: '4000' }];
// a member's own audience (/api/ads/mine): none, where they live (41), what they looked at (42 and 43), or off
const AD_MINE = [null, { on: true, place: [41], looked: [] }, { on: true, place: [], looked: [42, 43] }, { on: false, place: [], looked: [] }];
const AD_SETTINGS = [AD_DEFAULTS, { ...AD_DEFAULTS, spots: { ...AD_DEFAULTS.spots, search: false, native: false } }];

// the website's sums and sentences the apps write their own way (Words.swift, Words.kt), as cases both apps' tests
// check word for word (tests/fixtures/words/app.json): money, times, the account's status, the watchlist's states, the
// reminders and the balance. A change to one of these in src/lib changes the cases, and the apps' tests say so.
const at = (s) => new Date(s).toISOString();
// the documents as the API fills them: the marketplace's settings, and a business whose details need escaping
const LEGAL_SETTINGS = marketplaceSettings({ selling: { model: 'platform' } });
const LEGAL_SITE = { legalName: 'Bits & Bobs <Pty> "Ltd"', abn: '51 824 753 556', phone: '1300 897 324', email: 'help@tyrebiter.com.au', siteUrl: 'https://www.tyrebiter.com.au' };
const NOW = '2026-12-18T06:00:00.000Z';
const nowMs = Date.parse(NOW);
const ago_s = (seconds) => new Date(nowMs - seconds * 1000).toISOString();
const instants = [
  ...Array.from({ length: 12 }, (_, m) => at(Date.UTC(2026, m, 15, m * 2, m * 5))),
  '2026-12-18T13:29:56.605914+10:00', '2026-12-18T00:00:00+10:00', '2026-12-17T14:00:00Z', '2026-12-18T02:00:00Z', '2026-12-31T23:59:00+10:00',
  '2027-01-01T00:00:00+10:00', '2026-12-18 09:15:00+00', '2026-02-28T13:00:00Z', '2026-06-01T01:01:00Z',
];
const settingsVariants = [null, {}, { min_topup: 20, topup_fee_rate: 0.03, topup_fee_min: 2, withdrawal_fee: 5, min_withdrawal: 15, max_topup: 5000 },
  { min_topup: '12.5', withdrawal_fee: '4.10' }, { min_topup: '', topup_fee_rate: null, withdrawal_fee: 'nope' }, { min_withdrawal: 2, withdrawal_fee: 4.1 }];
const watchLots = [];
for (const status of ['live', 'sold', 'referred', 'offers', 'passed', 'cancelled', 'draft']) {
  for (const [mine, lead, win] of [[null, null, null], [500, 'Lusa Tino', null], [500, 'Oure Snavi', null], [700, 'Lusa Tino', 'Lusa Tino'], [700, 'Oure Snavi', 'Oure Snavi'], [null, 'Oure Snavi', 'Oure Snavi']]) {
    for (const ends of ['2026-12-18T07:00:00Z', '2026-12-18T05:00:00Z', null]) {
      watchLots.push({ status, ends_at: ends, my_max: mine, leader: lead, winner: win, mask: 'Lusa Tino', invoice_id: null, current_bid: 650, sold_price: status === 'sold' ? 720 : null });
    }
  }
}
// Buy Now only (migration 89): listed, sold, unsold or taken down by its seller
for (const status of ['live', 'sold', 'passed', 'cancelled']) {
  for (const ends of ['2026-12-18T07:00:00Z', '2026-12-18T05:00:00Z', null]) {
    watchLots.push({ status, ends_at: ends, my_max: null, leader: null, winner: null, mask: 'Lusa Tino', invoice_id: null, current_bid: 0, sold_price: status === 'sold' ? 35 : null, method: 'buynow' });
  }
}
// sold by an offer (migration 150): what it sold for stays private, whoever's looking, and so does who to: its buyer has their purchase
for (const method of [null, 'classified', 'buynow']) {
  for (const [mine, bought] of [[null, null], [null, 'inv-1'], [500, null], [500, 'inv-1']]) {
    watchLots.push({ status: 'sold', ends_at: '2026-12-18T05:00:00Z', my_max: mine, leader: null, winner: null, mask: 'Lusa Tino', invoice_id: bought, current_bid: 0, sold_price: null, method });
  }
}
// an asking price (migration 64): listed, ended, or taken down by its seller
for (const status of ['live', 'passed', 'cancelled']) {
  for (const ends of ['2026-12-18T07:00:00Z', '2026-12-18T05:00:00Z', null]) {
    watchLots.push({ status, ends_at: ends, my_max: null, leader: null, winner: null, mask: 'Lusa Tino', invoice_id: null, current_bid: 0, sold_price: null, method: 'classified' });
  }
}
// the filter sheet's cases: the groups each category shows, the makes and models in their order (counts from a search's
// facets, ties A to Z), the counts beside them, the years and the words with numbers in them; and the version check
const facetSets = [
  null, {}, { makes: { Toyota: 40, Ford: 40, Isuzu: 3, Mazda: 12, Kenworth: 1 }, models: { 'Toyota|HiLux': 30, 'Toyota|LandCruiser': 30, 'Toyota|Corolla': 2, 'Ford|Ranger': 40, 'toyota|Prado': 1 } },
  { makes: { 'Zzz Custom': 2 }, models: { 'Zzz Custom|One-off': 2 } },
];
const filterSets = [{}, { cat: 'cars' }, { cat: 'trucks' }, { cat: 'boats' }, { cat: 'cheap' }, { cat: 'car-parts' }, { cat: 'nope' }, { cat: 'utes', make: 'Ford' }, { make: 'Toyota' }, { cat: 'cars', make: 'toyota' },
  { cat: 'cars', make: 'Toyota', model: 'Supra' }, { cat: 'trucks', make: 'Isuzu' }, { make: 'Not A Make', model: 'X' }, { cat: 'motorbikes', make: 'Honda' }, { cat: 'caravans', make: 'Jayco' }];
// when the apps can't reach Tyrebiter (appStatus.ts): status.json and notice.json as the status page has them (status_page()
// with how to reach us, and staff's notice from GitHub), and odd ones, each read at a time (by the status page's server)
const STATUS_NOW = Date.parse('2026-12-22T15:00:00Z');
const statusAgo = (ms) => new Date(STATUS_NOW - ms).toISOString();
const statusPost = (kind, title, status, more = {}) => ({
  id: 7, kind, title, impact: kind === 'incident' ? 'major' : null, status, parts: ['buying'], starts_at: '2026-12-22T14:30:00+00:00', ends_at: null,
  resolved_at: null, created_at: '2026-12-22T14:30:00.123456+00:00', updated_at: '2026-12-22T14:40:00+00:00',
  updates: [{ status, body: 'We know bidding is down and we are fixing it.', at: '2026-12-22T14:40:00+00:00' }], ...more,
});
const statusJson = (at, state, current = [], more = {}) => ({
  at, state, parts: [{ key: 'buying', state }], current, past: [],
  contact: { site: 'https://tyrebiter.com.au', email: 'help@tyrebiter.com.au', phone: '1300 000 000' }, ...more,
});
const fresh = statusAgo(60_000);
const bidding = statusPost('incident', "Bidding isn't working", 'investigating');
const upkeep = statusPost('maintenance', 'Planned maintenance on payments', 'in_progress');
const later = statusPost('maintenance', 'Planned maintenance next week', 'scheduled');
const noticeJson = { title: 'Tyrebiter is down for maintenance', body: 'We are moving to a new database. Your bids are safe.', at: '2026-12-22T14:00:00Z' };
// what's on a screen as live prices are followed (livePrices.ts): closing in minutes, a while off, closed, an asking price, twice
// over, more than can be asked about at once, and nothing
const LIVE_NOW = Date.parse('2027-06-15T09:00:00.500Z');
const liveLot = (id, rev, minutes, o = {}) => ({ id, rev, status: 'live', method: 'auction', ends_at: minutes === null ? null : new Date(LIVE_NOW + minutes * 60_000).toISOString(), ...o });
const LIVE_LISTS = [
  [liveLot(10620, 9, 34), liveLot(10611, 27, 1.5), liveLot(10599, 10, 5000), liveLot(10700, null, 59.9, { method: 'buynow' }), liveLot(10701, 3, 60), liveLot(10611, 27, 1.5)],
  [liveLot(5, 1, 20, { method: 'classified' }), liveLot(6, 1, -0.1), liveLot(7, 1, -3, { status: 'sold' }), liveLot(8, 0, null), liveLot(9, 2, 20, { method: null })],
  [liveLot(10599, 57, 5000)], [], [liveLot(4, 1, -0.5, { status: 'passed' })],
  Array.from({ length: 70 }, (_, i) => liveLot(2000 - i, i, 1 + ((i * 37) % 70))),
];
// answers as they come: when each was asked and came by the device's steady clock, X-Now, Date and Cache-Control. A quicker one, one
// that was kept waiting, an old copy, an ordinary date after an exact one, and one after the device's been asleep; then a date to
// the second, one the device may keep, and what isn't a time at all
const OUR_CLOCKS = [
  [[1000, 1100, '5001040 5001040', null, null], [2000, 2030, '5002010 5002010', null, 'public, max-age=0, s-maxage=1'], [3000, 23_000, '5003020 5022970', null, null], [30_000, 30_050, '4985020 4985020', null, null],
    [31_000, 31_010, null, 'Thu, 01 Jan 1970 02:00:00 GMT', null], [32_000, 32_040, '5632020 5632020', null, null], [33_000, 33_020, '5633005 5633015', null, 'no-store']],
  [[1000, 1100, null, 'Thu, 31 Dec 2026 00:00:01 GMT', 'public, max-age=60, s-maxage=300'], [2000, 2100, null, 'Thu, 31 Dec 2026 00:00:01 GMT', 'public, max-age=0, s-maxage=15'], [2700, 2800, null, 'Thu, 31 Dec 2026 00:00:01 GMT', null],
    [4000, 4020, '1798675203010 1798675203012', 'Thu, 31 Dec 2026 00:00:03 GMT', null]],
  [[1000, 1100, 'nonsense', null, null], [2000, 2100, '5 4', 'not a date', null], [3000, 3100, '', '', '']],
];
// answers that didn't come, or don't say anything (steady.ts): the status, and what came with it as it was read
const STEADY_ANSWERS = [[0, null], [502, null], [502, '<html>Bad gateway</html>'], [503, null], [504, {}], [503, { error: '' }], [503, { error: 'Tyrebiter is very busy right now.', code: 'busy' }],
  [503, { error: 'Still waiting.', code: 'stripe_waiting' }], [503, { error: 'Not reached.', code: 'unreached' }], [503, { error: "Searching with a photo isn't on.", code: 'off' }], [503, { error: 'Off.' }],
  [500, { error: 'Something went wrong.' }], [500, null], [501, null], [408, null], [429, { error: 'Too many.' }], [200, {}], [204, null], [304, null], [400, { error: 'No.' }], [401, null], [402, { error: 'Declined.' }],
  [404, null], [409, { error: "We're still working on that.", code: 'running' }], [409, { error: "It's been done.", code: 'done' }], [409, { error: 'The Terms.' }], [409, null], [410, null]];
/** What came back each time something was sent (pressSaid()). */
const STEADY_BUSY = { status: 503, said: { error: 'Tyrebiter is very busy right now.', code: 'busy' } };
const STEADY_PRESSES = [[], [{ status: 0, said: null }], [STEADY_BUSY], [STEADY_BUSY, STEADY_BUSY], [STEADY_BUSY, { status: 0, said: null }, STEADY_BUSY], [STEADY_BUSY, { status: 502, said: '<html>' }],
  [STEADY_BUSY, { status: 503, said: { error: 'We cannot say.', code: 'busy', unsure: true } }, STEADY_BUSY], [{ status: 503, said: { error: 'Not reached.', code: 'unreached' } }],
  [{ status: 409, said: { error: "We're still working on that.", code: 'running' } }], [{ status: 0, said: null }, { status: 409, said: { error: "We're still working on that.", code: 'running' } }],
  [{ status: 503, said: { error: 'Still waiting.', code: 'stripe_waiting' } }], [{ status: 409, said: null }]];
const bannerInputs = [
  [null, null], ['x', null], [{}, null], [[], null], [statusJson('soon', 'ok'), null], [statusJson(5, 'ok'), null], [statusJson('', 'ok'), null],
  [statusJson(fresh, 'ok'), null], [statusJson(fresh, 'bogus'), null], [statusJson(fresh, 'major'), null], [statusJson(fresh, 'minor'), null],
  [statusJson(fresh, 'maintenance'), null],
  [statusJson(statusAgo(15 * 60_000), 'ok'), null], [statusJson(statusAgo(15 * 60_000 + 1), 'ok'), null], [statusJson(statusAgo(3 * 3600_000), 'major'), null],
  [statusJson('2026-12-22T14:59:00.123456+00:00', 'ok'), null], [statusJson('2026-12-22T15:50:00+10:00', 'ok'), null],
  [statusJson(fresh, 'major', [bidding]), null], [statusJson(statusAgo(3600_000), 'major', [bidding]), null],
  [statusJson(fresh, 'major', [{ ...bidding, status: 'identified' }]), null], [statusJson(fresh, 'major', [{ ...bidding, status: 'monitoring' }]), null],
  [statusJson(fresh, 'major', [{ ...bidding, status: 'weird' }]), null], [statusJson(fresh, 'major', [{ ...bidding, status: '' }]), null],
  [statusJson(fresh, 'major', [{ ...bidding, title: '   ' }]), null], [statusJson(fresh, 'major', [{ ...bidding, title: '  Search is slow  ' }]), null],
  [statusJson(fresh, 'major', [{ ...bidding, kind: 'outage' }]), null], [statusJson(fresh, 'major', ['x', null, 5, bidding]), null],
  [statusJson(fresh, 'maintenance', [upkeep]), null], [statusJson(fresh, 'ok', [later]), null], [statusJson(fresh, 'maintenance', [later, upkeep]), null],
  [statusJson(fresh, 'major', [upkeep, bidding]), null], [statusJson(fresh, 'major', [bidding, { ...bidding, title: "Search isn't working" }]), null],
  [statusJson(fresh, 'ok', 'x'), null],
  [statusJson(fresh, 'major', [bidding]), noticeJson], [null, noticeJson], ['x', noticeJson], [statusJson(fresh, 'ok'), { ...noticeJson, body: '' }],
  [statusJson(fresh, 'ok'), { ...noticeJson, title: '  ' }], [statusJson(fresh, 'ok'), { ...noticeJson, at: 'soon' }], [statusJson(fresh, 'ok'), 'null'],
  [statusJson(fresh, 'ok'), [noticeJson]], [statusJson(fresh, 'ok'), { title: '  Down for an hour  ', body: ' Back at 2 pm. ' }],
];

const appCases = {
  now: NOW,
  filterGroups: [null, '', 'cheap', 'nope', ...CATEGORIES.map((c) => c.key)].map((cat) => ({ cat, out: filterGroups(cat) })),
  // parts and gear (migration 155): what the make group is called, and the searches that go with a category
  filterMakeTitle: [null, '', 'cheap', ...CATEGORIES.map((c) => c.key)].map((cat) => ({ cat, out: filterMakeTitle(cat), any: filterAnyMake(cat) })),
  alsoSee: [{}, { q: 'exhaust' }, { cat: 'cheap' }, ...DISCOVER_ORDER.map((cat) => ({ cat })), { cat: 'motorbikes', make: 'Yamaha', model: 'MT-07', state: 'QLD', max: '9000' }, { cat: 'motorbike-parts', make: 'Yamaha', type: 'exhausts' },
    { cat: 'motorbike-gear', make: 'Shoei', type: 'helmets' }, { cat: 'boats', make: 'Quintrex', type: 'tinny' }, { cat: 'boat-parts', make: 'Yamaha' }, { cat: 'cars', make: 'Toyota', model: 'HiLux' }, { cat: 'car-stereos', make: 'Toyota' }]
    .map((f) => ({ f, out: alsoSee(f) })),
  sortsFor: [null, '', 'cheap', 'nope', ...CATEGORIES.map((c) => c.key)].flatMap((cat) => [false, true].map((near) => ({ cat, near, out: sortsFor(cat, near).map(([k]) => k) }))),
  // the details of parts and gear (migration 155): condition, type, then what it suits or its own brand, model and size
  partFacts: [{ category: 'motorbike-gear', kind: 'helmets', condition: 'new', make: 'Shoei', model: '', variant: 'Large' }, { category: 'motorbike-gear', kind: 'kids', condition: 'used', variant: '10 to 12' },
    { category: 'boat-parts', kind: 'outboards', condition: 'used', make: 'Yamaha', model: 'F90', variant: 'long shaft' }, { category: 'car-parts', kind: 'exterior', condition: 'used', make: 'Toyota', model: 'HiLux' },
    { category: 'motorbike-parts', kind: 'exhausts', condition: 'new', make: 'Yamaha', model: null }, { category: 'motorbike-parts', kind: 'other', condition: null, model: 'MT-07' }, { category: 'car-stereos', kind: null, condition: 'refurbished' }]
    .map((lot) => ({ lot, out: partFacts(lot).filter(([, v]) => v) })),
  // new, a demonstrator or used (migration 168): what a card says, what choosing one answers with it, and a card's line
  conditionTag: ['cars', 'boats', 'wrecked-cars', 'car-parts', null].flatMap((category) => ['new', 'demo', 'used', null, 'refurbished'].map((condition) => ({ category, condition, out: conditionTag(category, condition) }))),
  pickCondition: [['cars', ''], ['cars', 'registered'], ['cars', 'unregistered'], ['boats', ''], ['car-parts', ''], ['caravans', '']].flatMap(([category, registration]) => ['new', 'demo', 'used'].map((c) => ({ category, registration, c, out: pickCondition({ category, registration }, c) }))),
  specLine: [{ category: 'cars', condition: 'new', odometer: 38, transmission: 'Automatic', fuel: 'Diesel' }, { category: 'cars', condition: 'demo', odometer: 2900 }, { category: 'cars', condition: 'used', odometer: 142000, transmission: 'Automatic', fuel: 'Diesel' },
    { category: 'cars', condition: null, fuel: 'Petrol' }, { category: 'motorbikes', condition: 'new', odometer: 4, engine_cc: 689, lams: true }, { category: 'caravans', condition: 'new', kind: 'caravan', berths: 4, length_m: 6 }, { category: 'boats', condition: 'demo', kind: 'tinny', length_m: 4.2, hours: 12 },
    { category: 'trucks', condition: 'new', odometer: 120 }, { category: 'trailers', condition: 'new', kind: 'box', gvm_kg: 2000 }]
    .map((lot) => ({ lot, out: specLine(lot) })),
  // Reviews & advice: a card's line, who wrote it, when, how long it takes, and its drawing
  articles: [{ id: 1, section: 'reviews', words: 900, author: 'Jo Marsh', published_at: '2026-12-02T03:00:00Z' }, { id: 2, section: 'reviews', words: 219, author: 'Kai Reid', publisher: 'Sample Motoring', author_role: 'road tester', published_at: '2026-12-02T14:30:00Z', changed_at: '2026-12-04T03:00:00Z' },
    { id: 3, section: 'news', words: 0, published_at: '2026-01-31T15:00:00Z', changed_at: '2026-01-31T16:00:00Z' }, { id: 4, section: 'features', words: 1200, author: 'Jo Marsh', paid_by: 'Sample Tyres', published_at: '2026-07-01T00:00:00Z' },
    { id: 5, section: 'buying', topic: 'deal', words: 331, author: 'The Tyrebiter team', published_at: '2026-12-19T03:00:00Z', changed_at: '2026-12-20T03:00:00Z', checked_on: '2026-12-30' }, { id: 6, section: 'selling', words: 440, author: 'The Tyrebiter team', author_role: 'editors', published_at: '2026-12-19T03:00:00Z' },
    { id: 15, section: 'buying', words: 5, published_at: 'soon' }]
    .map((a) => ({ a, line: articleLine(a), by: articleByline(a), dates: articleDates(a), minutes: readMinutes(a.words), art: articleArt(a.id) })),
  articleDay: ['2026-12-30', '2026-12-29T13:59:59Z', '2026-12-29T14:00:00.123456+00:00', '', null, 'soon'].map((at) => ({ at, out: articleDay(at) })),
  latestArticles: [[], [{ items: [] }], [{ items: [{ id: 1, published_at: '2026-12-02T03:00:00Z' }, { id: 2, published_at: '2026-12-01T03:00:00Z' }] }, { items: [{ id: 3, published_at: '2026-12-02T03:00:00+00:00' }, { id: 9, published_at: '2026-12-02T13:30:00.5+10:00' }] },
    { items: [{ id: 5, published_at: '2026-11-02T03:00:00Z' }] }]].map((sections) => ({ sections, out: latestArticles(sections).map((a) => a.id) })),
  articleCount: [0, 1, 2, 1234].map((n) => ({ n, out: articleCount(n) })),
  // the New Car Showroom: what's here of a make or model, its price, and a data company's versions as a table
  hereLine: [[0, 0], [1, 0], [3, 1], [0, 1], [0, 2], [1200, 0]].map(([n, demo]) => ({ new: n, demo, out: hereLine({ new: n, demo }) })),
  fromLine: [{ here_from: 47990, from: 45000, state: 'QLD' }, { from: 45000, state: 'QLD' }, { from: 45000 }, { here_from: 0, from: 0 }, {}].map((x) => ({ x, out: fromLine(x) })),
  modelCount: [0, 1, 14].map((n) => ({ n, out: modelCount(n) })),
  versions: (() => {
    const v = { year: 2026, state: 'QLD', source: 'Sample Data', at: '2026-12-28T20:00:00Z', rows: [
      { name: 'Workmate', price: 47990, engine: '2.4 litre turbo', fuel: 'Diesel', trans: 'Manual', drive: 'Rear-wheel drive', power_kw: 110, torque_nm: 400, litres: 7.1, co2: 186, seats: 5, tow_kg: 2500, warranty: '5 years, unlimited km' },
      { name: 'SR5', price: 64990.5, engine: '2.8 litre turbo', fuel: 'Diesel', trans: 'Automatic', power_kw: 150, torque_nm: 500, litres: 8, tow_kg: 3500 }, { name: 'BEV', kwh: 23.5, range_km: 315, seats: 5 }] };
    const bare = { ...v, rows: [{ name: 'Workmate', fuel: 'Diesel' }, { name: 'SR5', fuel: '' }] };
    return [[v, 'Queensland'], [v, null], [bare, 'Queensland']].map(([versions, place]) => ({ versions, place, rows: versionRows(versions), note: versionNote(versions, articleDay(versions.at), place) }));
  })(),
  // near a place (migration 123): the search's place in words, a suggestion's line, and how far each card is
  nearLine: [['Toowoomba, QLD 4350', null], ['4350', '100'], ['Fortitude Valley, QLD 4006', '10'], ['2620', '75']].map(([near, within]) => ({ near, within, out: nearLine(near, within) })),
  placeLine: [{ name: 'Toowoomba', state: 'QLD', postcode: '4350', label: 'Toowoomba, QLD 4350' }, { name: null, state: 'QLD', postcode: '4350', label: '4350' }]
    .map((p) => ({ p, out: placeLine(p) })),
  distanceLine: [null, -1, 0, 0.4, 0.99, 1, 3.17, 12.5, 107, 1061, 12345.6].map((km) => ({ km, out: distanceLine(km) })),
  // Pick-up near me (migration 125): a coordinate as the apps send it, two decimal places, halves away from zero
  nearMeRound: [-27.4576, 153.035, -27.465, 153.0349, 0.004, -0.004, 0.015, -33.8688, 151.2093, 131.0369, -25.3444, 0, 12.345, -12.345, 89.999, -180]
    .map((x) => ({ x, out: nearMeRound(x) })),
  // photos at the size they're shown (photoSizes.ts): the width that covers a space (cropped to fill it), and the address
  // asked for (only our media route's listing photos and stores' pictures; never a spin's or the inside's)
  photoPixels: [[390, 293], [300, 300], [0, 600], [1080, 0], [-1, -1], [0, 120], [176, 132], [72, 52]].map(([width, height]) => ({ width, height, out: photoPixels(width, height) })),
  sizedPhoto: [['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.jpg', 600], ['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.jpg', 160],
    ['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.jpg', 161], ['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.jpg', 5000],
    ['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.jpg', 0], ['https://tyrebiter.com.au/media/store-images/2/logo.PNG', 112],
    ['https://tyrebiter.com.au/media/lot-photos/10716/f4a0.webp', 900], ['/media/lot-photos/1/a.jpeg', 300],
    ['https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg', 600], ['https://tyrebiter.com.au/media/lot-photos/insides/7c4e/large.jpg', 600],
    ['https://tyrebiter.com.au/media/ad-banners/x.jpg', 600], ['https://tyrebiter.com.au/media/lot-photos/1/a.jpg?width=320', 600],
    ['https://tyrebiter.com.au/media/lot-photos/1/a.gif', 600], ['http://127.0.0.1:54321/storage/v1/object/public/lot-photos/10716/f4a0.jpg', 600],
    ['https://photos.example/lot-photos/1/a.jpg', 600], ['https://tyrebiter.com.au/media/lot-photos/1/a b.jpg', 600]]
    .map(([url, pixels]) => ({ url, pixels, out: sizedPhoto(url, pixels) })),
  // a listing's video (migration 124): the links a seller pastes, read as the website reads them, and its page on YouTube
  youtubeId: ['dQw4w9WgXcQ', 'v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ',
    '  https://youtu.be/dQw4w9WgXcQ/  ', 'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', '', 'hello', 'https://vimeo.com/123456789',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/@tyrebiter',
    'https://youtu.be/dQw4w9WgXcQ/extra', 'javascript:alert(1)//youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aBcDeFgHiJk']
    .map((text) => { const id = youtubeId(text); return { text, out: id, watch: id ? youtubeWatch(id) : null }; }),

  paidOrder: [{}, { sort: 'featured' }, { sort: 'price' }, { sort: 'near', near: 'Toowoomba, QLD 4350' }, { sort: 'near' }, { view: 'closed' }, { cat: 'trucks' }, { cat: 'trucks', sort: 'ending' }]
    .map((f) => ({ f, out: paidOrder(f) })),
  saveLabel: [{}, { cat: 'cars' }, { cat: 'cars', sort: 'price' }, { cat: 'cars', make: 'Ford' }, { q: 'tinny' }, { sort: 'ending' }, { cat: 'trucks', view: 'closed' }]
    .map((f) => ({ f, out: saveLabel(f) })),
  // a saved search's new listings (migration 153; savedSearches.ts): the count beside it, the line under it, which listings
  // are new, the order the home page shows them in, and what opens one (its filters by name, newest first while something's
  // new, and which one it is)
  savedCounts: [null, 0, 1, 2, 47, 99, 100, 1234].map((n) => ({ n, count: newCount(n), line: newLine(n) })),
  // what an alert says when an answer typed in it didn't go (migration 174): why, in the API's words, and what they wrote
  alertFailed: [['answer', 'That question has been answered already.', 'It does, yes.'], ['reply', 'We couldn\'t reach Tyrebiter. Check your connection and try again.', '  Is Saturday at 10 all right? \n'],
    ['answer', 'An answer can\'t have {text} or $& in it.', 'Mine has {why} and $1'], ['reply', 'There was nothing to send.', ' \n ']].map(([act, why, text]) => ({ act, why, text, out: alertFailed(act, why, text) })),
  savedNew: [['2026-12-27T01:02:03.456789+00:00', '2026-12-26T01:02:03.456789+00:00'], ['2026-12-26T01:02:03+00:00', '2026-12-26T01:02:03+00:00'], ['2026-12-25T23:59:59.9+00:00', '2026-12-26T00:00:00+00:00'],
    ['2026-12-27T10:00:00+10:00', '2026-12-27T00:00:01+00:00'], ['2026-12-27T10:00:02+10:00', '2026-12-27T00:00:01+00:00'], [null, '2026-12-26T01:02:03+00:00'], ['2026-12-27T01:02:03+00:00', null], ['soon', '2026-12-26T01:02:03+00:00']]
    .map(([published, since]) => ({ published, since, out: isNew(published, since) })),
  savedFirst: [[], [0, 0, 0], [0, 3, null, 1, 0, 100, 2, 0], [null], [1, 2, 3, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 9]].map((counts) => ({ counts,
    out: savedFirst(counts.map((new_count, i) => ({ id: i, new_count }))).map((x) => x.id) })),
  savedParams: [{ query: { cat: 'cars', make: 'Toyota', max: '30000' }, new_count: 3 }, { query: { cat: 'cars', make: 'Toyota' }, new_count: 0 }, { query: { q: 'bull bar & tray' }, new_count: null },
    { query: {}, new_count: 100 }, { query: { near: 'Toowoomba, QLD 4350', within: '25', max: 5000, state: '' }, new_count: 1 }]
    .map((x) => { const q = { id: '0d0e0f00-1111-4222-8333-444455550000', ...x }; return { ...q, out: savedParams(q) }; }),
  filterMakes: filterSets.flatMap((f) => facetSets.map((facets) => ({ f, facets, out: filterMakes(f, facets) }))),
  filterModels: filterSets.flatMap((f) => facetSets.map((facets) => ({ f, facets, out: filterModels(f, facets) }))),
  // a state's districts to pick from (migration 127): A to Z, none without a state or for a state with one, the one chosen always there
  filterDistricts: [{}, { state: 'QLD' }, { state: 'ACT' }, { state: 'ACT', district: 'Unincorporated ACT' }, { state: 'QLD', district: 'Toowoomba' },
    { state: 'QLD', district: 'Somewhere Else' }, { district: 'Toowoomba' }, { state: 'TAS' }, { state: 'NT', district: 'Darwin' }, { state: 'XYZ' }]
    .map((f) => ({ f, out: filterDistricts(DISTRICTS[f.state] ?? null, f) })),
  filterCount: [null, 0, 1, 999, 1000, 1234567].map((n) => ({ n, out: filterCount(n) })),
  filterYears: [2026, 2030].map((year) => ({ year, out: filterYears(year).map(([y]) => y) })),
  filterWords: [null, 0, 1, 2, 1234].map((n) => ({ n, show: FILTER_WORDS.show(n), count: n == null ? null : FILTER_WORDS.count(n) }))
    .concat(['car', 'truck', 'boat'].map((one) => ({ one, anyType: FILTER_WORDS.anyType(one) }))),
  // a store's page and the list (pageWords.ts, stores.ts, abn.ts)
  storeLines: [
    { suburb: 'Rocklea', state: 'QLD', licence: 'MD 4321', abn: '51824753556', id_verified: true, since: '2026-01-05T00:00:00Z' },
    { suburb: null, state: 'NSW', licence: null, abn: '51 824 753 556', id_verified: false, since: null },
    { suburb: 'Hobart', state: null, licence: 'Dealer 9', abn: null, id_verified: true, since: '2025-12-31T14:30:00Z' },
    { suburb: '', state: '', licence: '', abn: '', id_verified: null, since: '' },
  ].map((s) => ({ store: s, meta: storeMeta(s), place: storePlace(s), record: storeRecord(s) })),
  formatAbn: ['51824753556', '51 824 753 556', '51-824-753-556', '518247', '', null, ' 51 8247 53556 '].map((v) => ({ v, out: formatAbn(v) })),
  storeWords: [0, 1, 12].map((n) => ({ n, selling: STORE_PAGE.selling(n), all: STORE_PAGE.all(n), category: STORE_PAGE.category('Trucks', n),
    bannerOf: STORE_PAGE.bannerOf(n + 1, 5), showBanner: STORE_PAGE.showBanner(n + 1, 5), locationCount: STORE_PAGE.locationCount(n) }))
    .concat([{ name: 'Bea Trucks', aboutDefault: STORE_PAGE.aboutDefault('Bea Trucks') }]),
  // one of a store's other locations (migration 109): where it is and how many it has live
  storeLocationLine: [
    { suburb: 'Yatala', state: 'QLD', listings: 12 }, { suburb: null, state: 'QLD', listings: 1 }, { suburb: 'Dalby', state: null, listings: 0 },
    { suburb: '', state: '', listings: 3 }, { suburb: null, state: null, listings: 0 },
  ].map((o) => ({ ...o, out: storeLocationLine(o) })),
  // a store's address on its page (migration 110): its street, suburb, state and postcode
  // a business's pin (storeMap.ts, migration 166): as every maps app reads it, directions to it, and a listing kept elsewhere
  pinText: [[-27.74212, 153.22877], [-12.4, 130.9], [-42.8452, 147], [-9.00004, 142.123456]].map(([lat, lng]) => ({ lat, lng, out: pinText({ lat, lng }), directions: directionsHref({ lat, lng }) })),
  elsewhereLine: [['Yatala', 'QLD'], [' yatala ', 'qld'], ['Yatala', 'NSW'], ['Dandenong', 'VIC'], ['', 'QLD'], [null, null], ['Yatala', null]].flatMap(([suburb, state]) =>
    [{ suburb: 'Yatala', state: 'QLD' }, { suburb: null, state: null }].map((pin) => ({ listing: { suburb, state }, pin, out: elsewhereLine({ suburb, state }, pin) }))),
  storeAddress: [
    { street: '12 Example Street', suburb: 'Launceston', state: 'TAS', postcode: '7250' }, { street: null, suburb: 'Launceston', state: 'TAS', postcode: null },
    { street: null, suburb: 'Launceston', state: 'TAS', postcode: '7250' }, { street: null, suburb: null, state: 'TAS', postcode: null },
    { street: ' 12 Example Street ', suburb: null, state: null, postcode: null }, { street: '', suburb: '', state: '', postcode: '' }, { street: null, suburb: null, state: null, postcode: null },
  ].map((o) => ({ ...o, out: storeAddress(o) })),
  // the makes a store is an authorised dealer for, on its page (migration 111)
  storeAuthorised: [
    [{ make: 'Toyota', slug: 'toyota', categories: ['buses', 'cars'] }, { make: 'Isuzu', slug: 'isuzu', categories: ['trucks'] }],
    [{ make: 'Jayco', slug: 'jayco', categories: ['caravans'] }], [{ make: 'Yamaha', slug: 'yamaha', categories: ['boats', 'motorbikes'] }],
    [{ make: 'Mitsubishi Fuso', slug: 'mitsubishi-fuso', categories: ['trucks', 'buses'] }, { make: 'Toyota', slug: 'toyota', categories: ['cars', 'buses', 'odd'] }],
    [{ make: 'Honda', slug: 'honda', categories: ['cars'] }, { make: 'Kia', slug: 'kia', categories: ['cars'] }, { make: 'Mazda', slug: 'mazda', categories: ['cars'] }],
    [{ make: 'Hino', slug: 'hino', categories: [] }], [],
  ].map((makes) => ({ makes, out: authorisedSentence(makes) })),
  storeSearch: (() => {
    const lots = [
      { id: 1, title: 'Isuzu NPR 300 tipper', make: 'Isuzu', model: 'NPR', year: 2016, subtitle: 'One owner', category: 'trucks' },
      { id: 2, title: 'Hino 500 tray', make: 'Hino', model: '500', year: '2012', subtitle: null, category: 'trucks' },
      { id: 3, title: 'Tandem plant trailer', make: null, model: null, year: null, subtitle: 'Ramps included', category: 'trailers' },
      { id: 4, title: 'ISUZU FRR pantech', make: 'Isuzu', model: 'FRR', year: 2019, subtitle: '', category: 'trucks' },
      { id: 5, title: 'Tag trailer 10 t', make: null, model: null, year: 2020, subtitle: null, category: 'trailers' },
      { id: 6, title: 'Bull bar', make: 'Toyota', model: 'HiLux', year: null, subtitle: null, category: 'car-parts' },
    ];
    return { lots, categories: storeCategories(lots), cases: [['', null], ['isuzu', null], ['  ISUZU   frr ', null], ['', 'trailers'], ['trailer ramps', 'trailers'], ['2016', null],
      ['hilux bull', 'car-parts'], ['nothing', null], ['one owner', 'trucks'], ['500', 'trailers']].map(([text, cat]) => ({ text, cat, out: storeSearch(lots, text, cat).map((l) => l.id) })) };
  })(),
  // a store's opening hours, a day at a time (hoursLine(); migration 79): "8:30 am to 5:30 pm", or "Closed"
  hoursLine: [[{ mon: ['08:30', '17:30'], sun: null }, 'mon'], [{ mon: ['08:30', '17:30'], sun: null }, 'sun'], [{ sat: ['00:00', '12:00'] }, 'sat'],
    [{ fri: ['12:30', '23:30'] }, 'fri'], [{}, 'tue'], [null, 'wed']].map(([hours, day]) => ({ hours, day, out: hoursLine(hours, day) })),
  // a business's dealer services as its tiles show them (serviceTiles(); migration 107): the reference site's order, unknown ones
  // left out, a link only while it's one the database would keep
  serviceTiles: [
    [{ kind: 'insurance', link: null }, { kind: 'workshop', link: ' https://westside.example.com.au/service ' }, { kind: 'parts', link: 'https://westside.example.com.au/parts?b=isuzu&o=1#top' }],
    [{ kind: 'detailing', link: 'https://westside.example.com.au' }, { kind: 'finance', link: '' }, { kind: 'trade_ins' }],
    [{ kind: 'parts', link: 'javascript:alert(1)' }, { kind: 'warranties', link: 'http://westside.example.com.au/w' }, { kind: 'finance', link: 'https://localhost/x' },
      { kind: 'workshop', link: 'https://user@westside.example.com.au/x' }, { kind: 'insurance', link: 'https://westside.example.com.au/x\n' }],
    [{ kind: 'workshop', link: `https://westside.example.com.au/${'x'.repeat(168)}` }, { kind: 'parts', link: `https://westside.example.com.au/${'x'.repeat(169)}` },
      { kind: 'finance', link: 'https://westside.example.com.au:8443/f' }, { kind: 'insurance', link: 'https://westside.example.com.au/a b' }],
    [{ kind: 'workshop', link: null, licence: '  MVRL  12345 ' }, { kind: 'parts', link: null, licence: 'MVRL 12345' }], [{ kind: 'workshop', link: null, licence: 'pending' }], [{ kind: 'workshop', link: null, licence: 'MRB <4821>' }], [{ kind: 'workshop', licence: '12' }],
    [], null,
  ].map((list) => ({ list, out: serviceTiles(list).map(({ key, link, licence }) => ({ key, link, licence: licence ?? null })) })),
  storeStart: [{}, { cat: 'trailers' }, { cat: 'utes' }, { q: 'x'.repeat(50) }, { cat: 'boats', q: 'tinny' }, { cat: '', q: '' }]
    .map((p) => ({ params: p, out: storeStart({ get: (k) => (k in p ? p[k] : null) }) })),
  // compare (compare.ts, compareRows.ts): the picks kept on the phone, the listings from a link, and the rows, with each
  // time worded by the phone ("when" here writes the time as it came, so the cases hold the rest)
  comparePicks: [null, 'x', [], [{ id: 1, title: 'A' }, { id: 1, title: 'again' }, { id: 2 }, { id: -3, title: 'no' }, { id: 4.5 }, { id: '5', title: 'text' }, { id: 6, title: 7 },
    { id: 8, title: 'eight' }, { id: 9, title: 'nine' }]].map((v) => ({ v, out: cleanPicks(v) })),
  compareIds: ['1,2,3', '3,3,2,1,9,8', '', null, 'a,1,-2,2.5,4', ' 7 , 8 '].map((v) => ({ v, out: compareIds(v) })),
  compareWords: [{ title: '2018 Toyota HiLux SR5', tickLabel: COMPARE_WORDS.tickLabel('2018 Toyota HiLux SR5') }]
    .concat([1, 2, 4].map((n) => ({ n, tray: COMPARE_WORDS.tray(n) }))),
  compareRows: (() => {
    const when = (iso) => `at ${iso}`;
    const auction = { id: 1, status: 'live', current_bid: 12500, start_price: 5000, buy_now_price: 20000, bid_count: 3, has_reserve: true, reserve_met: false,
      ends_at: '2026-12-21T09:00:00Z', year: 2018, category: 'cars', kind: 'ute', odometer: 142000, transmission: 'Automatic', fuel: 'Diesel', drive: '4WD',
      engine: '2.8L turbo diesel', engine_cc: 2755, seller_type: 'private', suburb: 'Fortitude Valley', state: 'QLD', pickup: 'allowed', pay_methods: ['bank', 'cash'] };
    const asking = { id: 2, status: 'live', method: 'classified', asking_price: 18500, start_price: 18500, near_offer: true, bid_count: 0, year: 2016, category: 'boats',
      kind: 'mystery', hours: 1234.5, seller_type: 'business', suburb: 'Hobart', state: 'TAS', pickup: 'must', pay_methods: ['bank', 'payid'] };
    const fresh = { id: 3, status: 'live', current_bid: 0, start_price: 900, bid_count: 0, has_reserve: false, ends_at: null, category: 'car-parts', state: 'WA', pickup: 'none',
      shipping: [{ label: 'Anywhere in WA', cost: 25 }], pay_methods: ['other'], pay_note: 'Bank cheque only' };
    const sold = { id: 4, status: 'sold', sold_price: 31000.5, current_bid: 31000.5, bid_count: 9, has_reserve: true, reserve_met: true, year: 2020, category: 'trucks',
      odometer: 0, engine_cc: 12800, seller_type: 'business', state: 'NSW', pickup: 'allowed' };
    const others = ['referred', 'offers', 'scheduled', 'passed', 'cancelled'].map((status, i) => ({ id: 10 + i, status, current_bid: 400, bid_count: 1, category: 'motorbikes' }));
    const empty = { id: 20, status: 'live', category: 'aircraft', bid_count: 0, current_bid: null, start_price: null };
    // sold by an offer (migration 150): no price
    const byOffer = { ...sold, id: 5, sold_price: null };
    // cars with a safety rating (migration 158), one that could be either of two and one that isn't rated
    const rated = { ...auction, id: 31, safety: 2, safety_top: 4 };
    // plus GST, with the full price beside it, and on application, with none (migration 164)
    const plus = { ...asking, id: 33, category: 'trucks', kind: 'tipper', price_type: 'plus_gst', asking_price: 49500, start_price: 49500 };
    const poa = { ...asking, id: 34, price_type: 'poa', asking_price: null, start_price: 0, near_offer: false, condition: 'new' };
    return [[auction, asking], [plus, poa, asking], [rated, { ...auction, id: 32, safety: 5, safety_top: 5 }, auction, asking], [auction, asking, fresh, sold], [fresh, empty], [byOffer, sold], others.slice(0, 4), [others[4], auction, { ...auction, id: 30, buy_now_price: 12000 }]]
      .map((lots) => ({ lots, rows: marketCompareRows(lots, when) }));
  })(),
  // the legal documents' pages and Help (pageWords.ts): each page's lines with and without a version, Help's sentences,
  // its search over the API's own answers, and the copy's bold and links read as runs (legalRuns(): every paragraph of
  // the documents with any markup or an escaped value in it, filled the API's way, and the odd cases)
  legalPages: Object.keys(LEGAL_PAGES).filter((doc) => APP_LEGAL.includes(doc)).flatMap((doc) => [null, '', 'Version 19 December 2026'].map((version) => ({
    doc, version, lede: LEGAL_PAGES[doc].lede(version), notice: LEGAL_PAGES[doc].notice ? LEGAL_PAGES[doc].notice(version) : null,
  }))),
  helpWords: [0, 1, 2, 12].map((n) => ({ n, answers: HELP_PAGE.answers(n) }))
    .concat([[null, 'help@tyrebiter.com.au'], ['', 'help@example.com'], ['1300 897 324', 'help@tyrebiter.com.au']].map(([phone, email]) => ({ phone, email, still: HELP_PAGE.still(phone, email) }))),
  helpSearch: (() => {
    const help = legalDoc('help', LEGAL_SETTINGS, LEGAL_SITE);
    const items = help.sections.flatMap(([, , qs]) => qs.map(([q, a]) => ({ q, a })));
    const queries = ['', ' ', 'a', 'balance', 'BALANCE', '  top   up  ', 'reserve met', 'pick-up', 'fee gst', 'zzz', 'a b', 'buyer fees', 'store', 'feedback reply', 'é', 'the'];
    return { items, cases: queries.map((query) => { const r = helpSearch(items, query); return { query, words: r.words, hits: r.hits.map((h) => items.indexOf(h)) }; }) };
  })(),
  legalRuns: [
    'Plain text', 'A <b>bold</b> word', 'See our <a class="blue" href="/terms">marketplace terms</a>.', '<b>One</b><b>Two</b>',
    'Bits &amp; Bobs &lt;Pty&gt; &quot;Ltd&quot; &#39;x&#39; &apos;y&apos; &#x2019; &#8217; &nbsp;|', '<a href="/x"><b>bold link</b> plain</a> after',
    'a < b and c > d', '<b1>no</b1> <br/>x<p>y</p>', "<A HREF='/privacy'>single</A>", '&bogus; &#0; &#xD800; &#1114112; &AMP; &Amp;', '</b>stray',
    '<a href="/a">open', '<a>none</a>', '<a href="">empty</a>', '<a data-href="/one" href="/two">which</a>', '<a href = "/spaced">spaced</a>', '<b>unclosed',
    '<strong>strong</strong> and <B>B</B>', '<a href="/a?x=1&amp;y=2">query</a>', '<b>a</b><a href="/l">b</a><b><a href="/l">c</a></b>', '', '<b></b>',
    '<a href="/t\u00A0x">nbsp</a>', '<i>italic</i> <em>em</em>', 'x <b', 'x <b>y', '<_b>no</_b>', '< b>no</ b>', '<b\tclass="x">tab</b>',
    '&#0000000000065; &#x0000000000041; &#X41; &#65abc; &#x; &x&amp; &amp &lt; &#99999999999; &#x110000; &#1114111;',
    ...['terms', 'seller-terms', 'website-terms'].flatMap((doc) => legalDoc(doc, LEGAL_SETTINGS, LEGAL_SITE).sections.flatMap((sec) => sec[2]).filter((p) => /[<&]/.test(p))),
  ].map((html) => ({ html, runs: legalRuns(html) })),
  // finance and insurance (pageWords.ts, finance.ts, partners.ts)
  loan: [[25000, 9, 60, 'weekly', 0, 0, 0], [25000, 9, 60, 'monthly', 5000, 350, 10], [8000, 0, 24, 'fortnightly', 0, 0, 0], [0, 9, 60, 'weekly', 0, 0, 0],
    [120000, 7.49, 84, 'monthly', 48000, 0, 0], [5000, 12.5, 12, 'weekly', 9000, 0, 0], [37650, 8.99, 36, 'fortnightly', 3765, 495, 8.5], [100, 30, 6, 'weekly', 0, 0, 0],
    [1999999, 5.25, 84, 'weekly', 0, 0, 0], [25000, 9, 1, 'monthly', 0, 0, 0]]
    .map(([amount, rate, months, freq, balloon, est, monthly]) => ({ amount, rate, months, freq, balloon, est, monthly, out: loan(amount, rate, months, freq, balloon, est, monthly) })),
  financeLines: [
    ...[[10716, true, false, null], [10716, false, false, null], [9, false, true, 'asking'], [9, true, true, null], [9, false, true, 'plus_gst'], [9, false, true, 'poa']].map(([id, buyNow, asking, way]) => ({ id, buyNow, asking, way, listing: FINANCE_PAGE.listing(id, buyNow, asking, way) })),
    ...[1, 2, 7].map((n) => ({ n, years: FINANCE_PAGE.years(n), interest: FINANCE_PAGE.interest(n) })),
    ...[true, false].map((lowest) => ({ lowest, rateHint: FINANCE_PAGE.rateHint(lowest) })),
    ...['week', 'fortnight', 'month'].map((freq) => ({ freq, perPeriod: FINANCE_PAGE.perPeriod(freq) })),
    ...['$5,000 to $100,000, 12 to 60 months'].map((range) => ({ range, outside: FINANCE_PAGE.outside(range) })),
    ...[null, '', 'a $25,000 secured loan over 3 years'].map((basis) => ({ basis, basisLine: FINANCE_PAGE.basis(basis) })),
    ...[10716, 7].map((id) => ({ insuranceId: id, insuranceListing: INSURANCE_PAGE.listing(id) })),
  ],
  partnerLines: [
    { licence: 'ACL 123456', blurb: 'Car and boat loans', min_amount: 5000, max_amount: 100000, min_term_months: 12, max_term_months: 60, establishment_fee: 350, monthly_fee: 10 },
    { licence: null, blurb: null, min_amount: null, max_amount: null, min_term_months: null, max_term_months: null, establishment_fee: null, monthly_fee: null },
    { licence: '', blurb: 'Brokers', min_amount: 0, max_amount: 2500.5, min_term_months: 0, max_term_months: 84, establishment_fee: 0, monthly_fee: 9.95 },
    { licence: 'AFSL 1', blurb: '', min_amount: 10000, max_amount: null, min_term_months: 24, max_term_months: null, establishment_fee: 1250.5, monthly_fee: 0 },
  ].map((p) => ({ p, about: partnerAbout(p), range: partnerRange(p), fees: partnerFees(p),
    fits: [[25000, 60], [2000, 60], [25000, 84], [10000, 24], [2500.5, 12], [100000, 12]].map(([amount, months]) => ({ amount, months, out: partnerFits(p, amount, months) })) })),
  financeStart: [[null, null], [null, '500'], [null, '9000000'], [null, 'x'], [null, '37650.6'], [null, ''],
    [{ method: 'classified', asking_price: 18500, start_price: 18000 }, '5'], [{ method: 'classified', asking_price: null, start_price: 18000 }, null],
    [{ buy_now_price: 9000, current_bid: 4000 }, null], [{ buy_now_price: null, current_bid: 4000.4, start_price: 5000 }, null], [{ buy_now_price: 0, current_bid: 0, start_price: 0 }, null],
    [{ current_bid: 4500.5, start_price: 100 }, null], [{ method: 'classified', asking_price: null, start_price: 0 }, null], [{ method: 'classified', asking_price: null, start_price: 0 }, '40000']]
    .map(([lot, price]) => ({ lot, price, out: financeStartPrice(lot, price) })),
  financeLinks: [
    { slug: 'sample-lender-a', amount: 25000, months: 60, lot: null },
    { slug: 'l', amount: 9000, months: 36, lot: { id: 7, make: 'Toyota', model: 'HiLux SR5', year: 2018 } },
    { slug: 'l', amount: 0, months: 12, lot: { id: 8, make: null, model: 'A&B / C+D', year: null } },
    { slug: 'l', amount: 1, months: 84, lot: { id: 9, make: 'Ūte*-._~!', model: 'Ç 50%', year: 0 } },
  ].map((c) => ({ ...c, out: financeLink(c.slug, c.amount, c.months, c.lot) }))
    .concat([
      { slug: 'i', v: { make: 'Ford', model: '', year: '2016', postcode: '4006' }, lot: { id: 9 } },
      { slug: 'sample-insurer-a', v: { make: 'Land Rover', model: 'Defender 110', year: '', postcode: '' }, lot: null },
      { slug: 'i', v: { make: 'A&B=C', model: 'x+y z', year: '20%', postcode: '#1' }, lot: null },
    ].map((c) => ({ ...c, insurance: true, out: insuranceLink(c.slug, c.v, c.lot) }))),
  insuranceFeature: [[700, 'excess_from'], [700.5, 'excess_from'], ['700', 'excess_from'], [true, 'hire_car'], [false, 'roadside'], ['', 'x'], [null, 'x'],
    ['Agreed', 'agreed_value'], [700, 'hire_car'], [0, 'excess_from'], [12.5, 'x']].map(([v, key]) => ({ v, key, out: insuranceFeature(v, key) })),
  insuranceFor: [[{ id: 7, title: 'A boat' }, '2016', 'Ford', 'Ranger'], [null, '2016', 'Ford', ''], [null, '', '', ''], [null, '', 'Isuzu', 'NPR']]
    .map(([lot, year, make, model]) => ({ lot, year, make, model, out: insuranceFor(lot, year, make, model), listing: lot ? listingFor(lot) : null })),
  consentText: [
    { name: 'Sample Lender A', licence: 'Australian Credit Licence 123456', commission_note: 'We may receive a referral fee of up to $150.', kind: 'finance' },
    { name: 'Sample Broker C', licence: null, commission_note: 'We may receive $150 ', kind: 'finance' },
    { name: 'Sample Insurer A', licence: 'AFSL 654321', commission_note: null, kind: 'insurance' },
    { name: 'Sample Insurer B', licence: '', commission_note: 'Commission: 10% of the first year', kind: 'insurance' },
    { name: 'Sample Mobile Inspections', licence: null, commission_note: null, kind: 'inspection' },
    { name: 'Sample Heavy Haulage', licence: null, commission_note: 'Referral fee $50.', kind: 'transport' },
    { name: 'Sample Warranty Co', licence: 'AFSL 1', commission_note: null, kind: 'warranty' },
  ].flatMap((p) => [true, false].map((withVehicle) => ({ p, withVehicle, out: consentText(p, withVehicle) }))),
  leadWords: ['finance', 'insurance', 'inspection', 'transport', 'warranty'].map((kind) => ({
    kind, title: LEAD_WORDS.title(kind, 'Sample Lender A'), sent: LEAD_WORDS.sent('Sample Lender A', kind), send: LEAD_WORDS.send(kind),
    postcode: LEAD_WORDS.postcode(kind, true), postcodeOptional: LEAD_WORDS.postcode(kind, false),
  })).concat([{ name: 'Sample Insurer A', mobile: LEAD_WORDS.mobile('Sample Insurer A'), direct: LEAD_WORDS.direct('Sample Insurer A'), theirPrivacy: LEAD_WORDS.theirPrivacy('Sample Insurer A') }]),
  financeBox: [[{ amount: 25000, months: 60, rate: 8.99, basis: 'a $30,000 secured loan over 5 years' }, false, false],
    [{ amount: 18500, months: 84, rate: 7.5, basis: 'a $25,000 loan over 3 years' }, true, false], [{ amount: 9000.4, months: 36, rate: 12, basis: 'x' }, false, true],
    [{ amount: 71500, months: 60, rate: 6.99, basis: 'a $30,000 secured loan over 5 years' }, false, true, 'plus_gst']]
    .map(([e, buyNow, asking, way = null]) => ({ e, buyNow, asking, way, out: FINANCE_BOX.note(e, buyNow, asking, way) })),
  isPostcode: ['4006', '400', '40066', 'abcd', ' 4006', '０４００', ''].map((v) => ({ v, out: isPostcode(v) })),
  versionOlder: [['1.0.0', '1.0.0'], ['1.0.0', '1.0.1'], ['1.2', '1.2.0'], ['1.10.0', '1.9.9'], ['2', '1.99.99'], ['1.0.0', '2.0'], ['0.9.12', '0.10.0'], ['1.0.0.5', '1.0.0.9'],
    ['', '1.0.0'], ['1.0.0', ''], ['1.x.0', '1.1.0']].map(([a, b]) => ({ a, b, out: versionOlder(a, b) })),
  // when the apps can't reach Tyrebiter (appStatus.ts): what the banner says from the status page's two files at a time,
  // the status page for an app not told yet, the time by the status page's server, /api/health read, what a check
  // found, and which answers start one
  appBanner: bannerInputs.map(([status, notice]) => ({ status, notice, now: STATUS_NOW, out: appBanner(status, notice, STATUS_NOW) })),
  // and with how old what's on the screen is (appTop(): `at` is said as it's given here, for the test to put in)
  appTop: ['fine', 'down', 'offline'].flatMap((found) => [null, 2, 3, 95].flatMap((minutes) => {
    const banner = found === 'down' ? { title: 'Tyrebiter is down', line: minutes === 2 ? null : 'Looking into it.' } : null, from = minutes === null ? null : STATUS_NOW - minutes * 60_000;
    return [{ found, banner, from, now: STATUS_NOW, said: '9:41 pm', out: appTop(found, banner, from, STATUS_NOW, () => '9:41 pm') }];
  })),
  // what counts as no answer (steady.ts), whether something's asked for or sent again, and how long after
  noAnswer: STEADY_ANSWERS.map(([status, said]) => ({ status, said, out: { noAnswer: noAnswer(status, said), saysNothing: saysNothing(status, said), pressAgain: pressAgain(status, said) } })),
  waitBefore: ['presses', 'app'].flatMap((kind) => [1, 2, 3, 4, 5].flatMap((tries) => [[0, null], [0.5, null], [1, null], [0.5, '3'], [0.5, '600'], [0.5, 'soon'], [0.5, ' 7 '], [0.25, '-1']]
    .map(([random, retryAfter]) => ({ kind, tries, random, retryAfter, out: waitBefore(kind, tries, random, retryAfter) })))),
  pressSaid: STEADY_PRESSES.map((heard) => ({ heard, out: pressSaid(heard) })),
  oldBy: [[null, null], [null, '40'], ['1', null], ['1', '83'], ['600', '12'], ['0', '12'], ['', '5'], ['yes', '5'], [' 90 ', ' 5 '], ['1', 'x'], ['-4', '5'], ['1.5', '2']]
    .map(([oldCopy, age]) => ({ oldCopy, age, out: oldBy(oldCopy, age) })),
  steadyFrom: [null, 0, 60_000, 179_999, 180_000, 5_000_000].map((ago) => ({ at: ago === null ? null : STATUS_NOW - ago, now: STATUS_NOW, said: '9:41 pm', out: steadyFrom(ago === null ? null : STATUS_NOW - ago, STATUS_NOW, () => '9:41 pm') })),
  // live prices (livePrices.ts): which of a screen's listings are followed, what's asked and how often, a listing's bids as they
  // are now, and whether it's the member in front, or theirs
  toFollow: LIVE_LISTS.flatMap((list) => [true, false].map((own) => ({ list, own, now: LIVE_NOW, out: toFollow(list, LIVE_NOW, own).map((l) => l.id) }))),
  liveAddress: LIVE_LISTS.slice(0, 3).flatMap((list) => [{}, { bids: true }, { extra: true }, { bids: true, extra: true }].map((o) => ({ list, bids: !!o.bids, extra: !!o.extra, out: liveAddress(list, o), look: lookAddress(list, o) }))),
  askAgainIn: [0, 1, 2, 3, 4, 5, 40].flatMap((tries) => [0, 0.5, 1].map((random) => ({ tries, random, out: askAgainIn(tries, random) }))),
  lookAgainIn: LIVE_LISTS.map((list) => ({ list, now: LIVE_NOW, out: lookAgainIn(list, LIVE_NOW) })),
  lookAsWell: LIVE_LISTS.flatMap((list) => [0, 1, 4].map((tries) => ({ list, now: LIVE_NOW, tries, out: lookAsWell(list, LIVE_NOW, tries) }))),
  bidsNow: [[0, 0], [3, 3], [10, 10], [10, 14], [10, 3], [9, 20]].map(([last, had]) => {
    const row = (i, from) => ({ amount: 5000 - i * 50, created_at: new Date(LIVE_NOW - (i + from) * 1000).toISOString(), is_auto: i % 3 === 1, bidder_mask: `Bidder ${i % 4}` });
    const a = Array.from({ length: last }, (_, i) => row(i, 0)), b = Array.from({ length: had }, (_, i) => row(i, 4));
    return { last: a, had: b, out: bidsNow(a, b) };
  }),
  inFront: [['Lusa Tino', 'Lusa Tino', null], ['Oure Snavi', 'Lusa Tino', null], [null, null, null], ['Lusa Tino', null, null], [null, 'Lusa Tino', 'inv-1'], [null, null, 'inv-1']]
    .map(([name, mask, invoice]) => ({ name, mask, invoice, leading: isLeading({ leader: name, mask }), winner: isWinner({ winner: name, mask, invoice_id: invoice }) })),
  bidSaid: [[550, 1, null], [550, 5, 'Winning, your bid $500'], [1_250_500, 12, 'Outbid · your bid $1,250,000'], [12.5, 2, '']].map(([current_bid, bid_count, tag]) => ({ current_bid, bid_count, tag, out: bidSaid({ current_bid, bid_count }, tag) })),
  // the time by our clock (serverClock.ts), as it's heard: what a device knows after each answer
  ourClock: OUR_CLOCKS.map((heard) => {
    let c = null;
    return heard.map(([sent, got, now, date, cache]) => { c = clockHeard(c, sent, got, now, date, cache); return { sent, got, now, date, cache, out: c && { ...c, ahead: clockAhead(c) } }; });
  }),
  // ads in the apps (migration 121): what a spot shows (adFor(): its banner's id, or none: the apps never show the "Ad
  // space" card), by spot, page, time and turn, from each list of banners; where the ads go among results (feedAdSlots());
  // why one's there (adWhy()); the size a spot shows in a space (boxFor()); what a search's or a listing's page is about
  // (searchContext(), listingContext()); and a view's body (adSeenBody())
  adLists: { banners: [AD_BANNERS, AD_OWNED, AD_BOOST], settings: AD_SETTINGS.map((x) => ({ spots: x.spots })), now: AD_NOW },
  adFor: [AD_BANNERS, AD_OWNED, AD_BOOST].flatMap((banners, list) => AD_SETTINGS.flatMap((settings, set) => ['home', 'search', 'lot', 'watch', 'native'].flatMap((spot) =>
    // (Dealer Ads' list, by each member's own audience, at fewer turns and only now: the turns and times are the other
    // lists' to show)
    AD_CONTEXTS.flatMap((ctx) => (list === 2 ? AD_MINE : [null]).flatMap((mine) => (list === 2 ? [0, 1, 7] : [0, 1, 2, 7]).flatMap((n) => (list === 2 ? [AD_NOW] : [AD_NOW, null]).map((now) => {
      const pick = adFor(spot, settings, banners, now, n, ctx, mine);
      return { list, set, spot, ctx, ...(list === 2 ? { mine } : {}), n, now, out: pick?.show === 'banner' ? pick.banner.id : null };
    }))))))),
  // migration 149: why Dealer Ads are this person's (adChosen()): the page's postcode first, then where they live,
  // then what they looked at
  adChosen: AD_BOOST.filter((b) => b.campaign || b.kind === 'paid').flatMap((b) => AD_CONTEXTS.flatMap((ctx) => AD_MINE.map((mine) => ({ id: b.id, ctx, mine, out: adChosen(b, ctx, mine) })))),
  feedAdSlots: [0, 3, 4, 5, 7, 8, 10, 11, 12, 13, 18, 19, 24, 25, 40].flatMap((count) => [1, 2, 3, 4, 5, 12].map((cols) => ({ count, cols, out: feedAdSlots(count, cols) }))),
  adWhy: [
    { kind: 'ours' }, { kind: 'ours', buy: 'views', aim: { cats: ['cars'], states: [], min: null, max: null } }, { kind: 'paid' }, { kind: 'paid', buy: 'day' }, { kind: 'paid', buy: 'week' },
    { kind: 'paid', buy: 'views' }, { kind: 'paid', buy: 'views', aim: { cats: [], states: [], min: null, max: null } },
    { kind: 'paid', buy: 'views', aim: { cats: ['boats'], states: ['QLD'], min: 20000, max: 50000 } },
    { kind: 'paid', buy: 'views', aim: { cats: ['cars', 'caravans', 'trucks'], states: [], min: null, max: null } },
    { kind: 'paid', buy: 'views', aim: { cats: [], states: ['QLD', 'NSW', 'vic'], min: 1500, max: null } },
    { kind: 'paid', buy: 'views', aim: { cats: ['car-parts', 'moon'], states: ['XX'], min: null, max: 999 } },
    { kind: 'paid', buy: 'views', aim: { cats: ['motorbikes', 'boats'], states: ['WA'], min: 0, max: 0 } },
  ].flatMap((b) => [null, 'near', 'place', 'looked', 'moon'].map((chosen) => ({ b, chosen, out: adWhy(b, chosen) }))),
  boxFor: AD_SPOT_KEYS.flatMap((spot) => [0, 300, 727, 728, 969, 970, 1400].map((width) => ({ spot, width, out: boxFor(spot, width) }))),
  searchContext: [{ cat: 'cars', state: 'QLD', min: '10000', max: '30000' }, { cat: 'boats', min: 'x', max: '-1' }, {}, { state: 'nsw', max: '2500.5' }, { cat: '', state: '', min: '', max: '0' },
    { cat: 'cars', near: 'Toowoomba, QLD 4350' }, { near: '4350' }, { near: ' 4000 ' }, { near: 'Toowoomba' }, { near: '43500' }, { near: 'Mount Isa, QLD 4825', within: '50' }]
    .map((f) => ({ f, out: searchContext(f) })),
  listingContext: [{ category: 'cars', state: 'VIC', current_bid: 12500, start_price: 9000 }, { category: 'boats', state: 'QLD', current_bid: 0, start_price: 30000 },
    { category: 'car-parts', state: 'WA', current_bid: null, start_price: null }, { category: null, state: null, current_bid: '4000', start_price: 1 }, {}]
    .map((l) => ({ l, out: listingContext(l) })),
  adSeenBody: [[4, 'search', '300x250', { cat: 'cars', state: 'qld' }], [6, 'native', '702x367', { cat: 'boats' }], [1, 'home', '970x250', null], [5, 'watch', null, { state: 'NSW' }]]
    .map(([id, spot, size, ctx]) => ({ id, spot, size, ctx, out: JSON.parse(adSeenBody(id, spot, size, ctx)) })),
  statusPageFor: ['https://tyrebiter.com.au', 'https://www.tyrebiter.com.au/', 'https://TYREBITER.com.au', 'https://tyrebiter.com.au:8443/x', 'http://localhost:3000',
    'http://10.0.2.2:5000', 'https://[::1]:8080', 'https://staging.tyrebiter.com.au', 'not a url', ''].map((url) => ({ url, out: statusPageFor(url) })),
  serverNow: [['Tue, 22 Dec 2026 15:00:00 GMT', null], ['Tue, 22 Dec 2026 15:00:00 GMT', '12'], ['Tue, 22 Dec 2026 15:00:00 GMT', '0'], ['Tue, 22 Dec 2026 15:00:00 GMT', ''],
    ['Tue, 22 Dec 2026 15:00:00 GMT', 'abc'], ['Tue, 22 Dec 2026 15:00:00 GMT', '-5'], ['Wed, 23 Dec 2026 01:02:03 GMT', '300'], ['soon', '12'], [null, null], ['', '5']]
    .map(([date, age]) => ({ date, age, fallback: STATUS_NOW, out: serverNow({ get: (n) => (n === 'date' ? date : n === 'age' ? age : null) }, STATUS_NOW) })),
  readHealth: [[200, '{"ok":true}'], [200, '  {"ok":true}  '], [200, '{"ok":false}'], [200, 'true'], [200, ''], [503, '{"ok":false,"reason":"check"}'],
    [503, '{"ok":false,"reason":"clock"}'], [503, '{"ok":false,"reason":"database"}'], [503, '{"ok":false,"reason":"other"}'], [503, '{"ok":true}'],
    [502, '{"ok":true}'], [503, '<html>Service Unavailable</html>'], [0, ''], [500, '{"ok":false,"reason":"database"}']]
    .map(([status, body]) => ({ status, body, out: readHealth(status, body) })),
  appReach: ['ok', 'check', 'clock', 'database', 'unreachable'].flatMap((health) => [true, false].map((answered) => ({ health, answered, out: appReach(health, answered) }))),
  troubled: [0, 200, 204, 301, 304, 400, 401, 404, 429, 499, 500, 502, 503, 504, 599].map((status) => ({ status, out: troubled(status) })),
  money: [0, 1, 10, 10.25, 0.81, 49, 1234567, -5, -0.5, 99.999, 1000000.5, 4.1, 12.5, 359.7].flatMap((n) => [
    { n, cents: false, out: money(n, false) }, { n, cents: true, out: money(n, true) }, { n, auto: true, out: moneyAuto(n) },
  ]),
  ago: [0, 5, 59, 60, 61, 3599, 3600, 3601, 7200, 86399, 86400, 129600, 172799, 172800, 30 * 86400, 200 * 86400, -30].map((s) => ({ iso: ago_s(s), out: ago(ago_s(s), nowMs) }))
    .concat([{ iso: '', out: ago('', nowMs) }, { iso: 'nope', out: ago('nope', nowMs) }]),
  dateTime: instants.map((iso) => ({ iso, out: dateTime(iso) })),
  dateLong: instants.map((iso) => ({ iso, out: dateLong(iso) })),
  // the balance page's dates ("18 Dec 2026", Brisbane time)
  day: instants.map((iso) => ({ iso, out: new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' }) })),
  maskMobile: ['0412345678', '0412 345 678', '+61412345678', '041234', '', null, 'ring me'].map((m) => ({ m, out: maskMobile(m) })),
  accountStatus: [
    [{ details_done: false, mobile_verified: false, balance: 0 }, 3, 10], [{}, 1, 10], [{ details_done: true, mobile_verified: true }, 1, 10],
    [{ details_done: true, mobile_verified: false }, 2, 10], [{ balance: '12.5' }, 0, 10], [{ balance: 0 }, 0, 10], [{ balance: -3.25 }, 0, 10],
    [{ balance: 1234.5 }, 0, 20], [{ balance: null }, 0, 12.5], [{ details_done: true, mobile_verified: true, balance: 5 }, 1, 12.5],
  ].map(([p, missing, min]) => ({ profile: p, missing, min, ...accountStatus(p, missing, min) })),
  suspended: [null, '', 'unpaid sale', 'Didn’t pay for listing #10432'].map((reason) => ({ reason, out: suspendedLine(reason) })),
  joinSteps: [10, 12.5, 20].map((min) => ({ min, steps: joinStepList(min).map(([n, title, detail]) => ({ n, title, detail })) })),
  watchState: watchLots.map((l) => ({ lot: l, ...watchState(l, nowMs) })).map((c) => ({ ...c, result: watchResult(c.lot, c.k) })),
  watchSummary: [
    { total: 0, live: 0, soon: 0, winning: 0, outbid: 0 }, { total: 1, live: 1, soon: 0, winning: 0, outbid: 0 }, { total: 5, live: 3, soon: 2, winning: 1, outbid: 1 },
    { total: 12, live: 0, soon: 0, winning: 0, outbid: 0 }, { total: 0, live: 0, soon: 1, winning: 0, outbid: 2 },
  ].map((c) => ({ counts: c, out: watchSummary(c) })),
  outbidOn: [1, 2, 10].map((n) => ({ n, out: outbidOn(n) })),
  reserveTag: [[false, false], [true, false], [true, true], [false, true]].map(([has, met]) => ({ has_reserve: has, reserve_met: met, out: reserveTag({ has_reserve: has, reserve_met: met }).t })),
  removed: ['2018 Toyota HiLux SR5', ''].map((title) => ({ title, out: WATCH_TOAST.removed(title) })),
  remind: [null, 1, 12, 24, 6, undefined].map((h) => ({ hours: h ?? null, label: remindLabel(h) }))
    .concat(REMIND_CHOICES.map(([h, label]) => ({ hours: h, option: remindOption(h, label), label }))),
  alertOn: (() => {
    const prefs = { outbid: { push: false, email: true }, marketing: { email: true }, searches: { sms: true, push: true } };
    return ALERT_KINDS.flatMap((kind) => ['push', 'email', 'sms'].flatMap((ch) => [true, false].flatMap((market) =>
      [prefs, null].map((p) => ({ prefs: p, kind, ch, market, out: alertOn(p, kind, ch, market) })))));
  })(),
  balance: settingsVariants.map((s) => ({
    settings: s, rules: balanceRules(s), minWithdrawal: minWithdrawal(s), authenticate: authenticateLine(s), feeLine: topUpFeeLine(s), withdraw: withdrawLine(s),
    fees: [0, 10, 39.99, 40, 40.01, 100, 333.33, 10000].map((amount) => ({ amount, fee: topUpFee(amount, s), payout: withdrawalPayout(amount, s) })),
    // in debt, the least a top-up can be is what's owed (migration 133)
    least: [null, 0, 25, -1, -7.5, -9.999, -10, -49.5].map((balance) => ({ balance, out: leastTopUp(balance, s) })),
  })),
  gstMonth: ['2026-12', '2027-01', '2026-9', 'nope', '2026-13'].map((m) => ({ month: m, out: gstMonthName(m) })),
  // buying (buyWords.ts): the next bid the database takes, the bid box's lines, confirming, Buy Now, the closed states,
  // offers, a purchase, quick bids from the watchlist, how it's delivered and paid for, and feedback's checks
  nextBid: [[0, 0, 0], [0, 0, 500], [0, 0, 0.4], [1, 1, 0], [10, 1, 0], [199, 1, 0], [200, 1, 0], [400, 1, 0], [999, 2, 0], [1000, 2, 0], [4900, 3, 100], [4999, 2, 0],
    [5000, 4, 0], [19750, 8, 0], [19999, 8, 0], [20000, 9, 0], [24950, 9, 0], [24999, 9, 0], [25000, 9, 0], [125000, 40, 0], [0, 0, 1500], [900, 0, 500]].map(([current_bid, bid_count, start_price]) => ({ current_bid, bid_count, start_price, out: nextBid({ current_bid, bid_count, start_price }) })),
  bidLines: [100, 5100, 20500, 1234567].map((n) => ({
    n, buyTitle: BUY_NOW.title(n), sold: soldLine(false, n), soldMine: soldLine(true, n), offerLast: OFFER.last(n, 'pending'), offerLastDeclined: OFFER.last(n, 'declined'),
    offerAsk: OFFER.ask(n),
  })),
  // a bid or an auto-bid (bidding.ts, migration 154): for each side of a listing, the next bid, the most a plain one can
  // be, what's over and under the amount, where it starts, the button, why an amount can't go in, and the step before it's placed
  bidding: (() => {
    const S = (o = {}) => ({ bid: 500, bids: 4, start: 100, reserve: false, buyNow: null, leading: false, max: null, auto: false, ...o });
    const name = '2018 Toyota HiLux SR5';
    return [
      // nobody's bid yet: a low start, a high one, none, with a reserve and Buy Now
      S({ bid: 0, bids: 0, start: 1 }), S({ bid: 0, bids: 0, start: 250 }), S({ bid: 0, bids: 0, start: 0 }), S({ bid: 0, bids: 0, start: 1, reserve: true, buyNow: 900 }), S({ bid: 0, bids: 0, start: 24000, buyNow: 31000 }),
      // others are bidding
      S(), S({ bid: 45, bids: 1 }), S({ bid: 99, bids: 2 }), S({ reserve: true, buyNow: 1500 }), S({ bid: 24950, bids: 31, reserve: true }), S({ bid: 61200, bids: 40 }),
      // Buy Now's price is the next bid, or less than it
      S({ bid: 995, bids: 9, reserve: true, buyNow: 1000 }), S({ bid: 33990, bids: 12, reserve: true, buyNow: 34000 }), S({ bid: 995, bids: 9, reserve: true, buyNow: 1000, leading: true, max: 995 }),
      // outbid: by their own bid, their auto-bid
      S({ max: 450 }), S({ max: 495, auto: true }), S({ max: 450, auto: true, reserve: true, buyNow: 1500 }),
      // in front: a plain bid, an auto-bid with some to go and all in, with a reserve still to meet, and before their side is known
      S({ leading: true, max: 500 }), S({ leading: true, max: 1000, auto: true }), S({ leading: true, max: 500, auto: true }), S({ leading: true, max: 500, reserve: true }),
      S({ leading: true, max: 500, auto: true, reserve: true, buyNow: 1500 }), S({ bid: 52000, bids: 30, leading: true, max: 60000, auto: true }), S({ leading: true }),
    ].map((s) => ({
      s, next: bidNext(s), most: bidMost(s), either: bidEither(s), front: bidFront(s), tag: bidTag(s), picks: [null, true, false].map((p) => ({ picked: p, auto: bidAuto(s, p) })),
      ways: [false, true].map((auto) => ({
        auto, start: bidStart(s, auto), least: bidLeast(s, auto), hint: bidHint(s, auto), button: bidButton(s, auto),
        amounts: [...new Set([0, s.bid - 1, s.bid, bidNext(s) - 1, bidNext(s), bidNext(s) + 49, bidNext(s) * 2 + 1, bidNext(s) * 2 + 50, bidNext(s) + 2100, bidMost(s), bidMost(s) + 1, 50000, ...[s.max, s.buyNow, s.buyNow && s.buyNow - 1].filter(Boolean)])]
          .filter((n) => n >= 0).sort((a, b) => a - b).map((n) => ({ n, problem: bidProblem(s, n, auto), check: n ? bidCheck(s, name, n, auto) : null })),
      })),
    }));
  })(),
  bidYours: [[505, false], [1000, true], [1234567, true]].map(([max, auto]) => ({ max, auto, out: bidYours(max, auto) })),
  bidDone: ['leading', 'outbid'].flatMap((status) => [false, true].flatMap((auto) => [[505, 505], [505, 1000], [1010, 1000]].flatMap(([current_bid, max]) =>
    [[false, true], [true, true], [false, false], [true, false]].map(([extended, reserve_met]) => { const d = { status, auto, current_bid, max, extended, reserve_met }; return { d, out: bidDone(d) }; })))),
  untilClose: [true, false].map((has) => ({ hasReserve: has, out: bidUntilClose(has) })),
  buyLead: ['2018 Toyota HiLux SR5', 'A set of 17-inch alloys'].map((title) => ({ title, out: BUY_NOW.lead(title) })),
  sold: [null, 0, 31000.5].map((price) => ({ price, out: soldLine(false, price) })),
  payWays: [[['Bank transfer'], false], [['Bank transfer', 'PayID', 'Cash'], true], [[], false], [['Cash on pick-up'], true]].map(([ways, gst]) => ({ ways, gst, out: payWays(ways, gst), buyNote: BUY_NOW.note(ways) })),
  referred: [[true, 4100, '2026-12-21T09:00:00Z'], [false, 4100, '2026-12-21T09:00:00Z'], [true, 950, null]].map(([leading, bid, by]) => ({ leading, bid, by, out: referredLine(leading, bid, by) })),
  offerLine: ['2026-12-21T09:00:00Z', null, '2027-01-02T13:59:00Z'].map((by) => ({ by, out: OFFER.line(by) })),
  purchase: [['TB-10432', 'rory_qld', 31000, '2026-12-21T09:00:00Z', true], ['TB-9', 'Brisbane Utes Pty Ltd', 950.5, null, false]].map(([ref, who, price, by, inc]) => ({
    ref, who, price, by, inc, record: PURCHASE.record(ref), bought: PURCHASE.bought(who, price), gst: PURCHASE.gst(inc), pay: PURCHASE.pay(who, price, by),
    cancelled: PURCHASE.cancelled(inc), pickup: PURCHASE.pickup('1 Test Street, Fortitude Valley QLD 4006', inc ? 'Ring the bell at the back gate' : null),
  })),
  delivery: [
    // shipping, the reference site's way (migration 90): free, each item's or the order's, none to pick up, arranged after the sale
    { pickup: 'none', ship_free: true }, { pickup: 'must', ship_free: true, shipping: [{ label: 'Courier', cost: 5 }], ship_arrange: true, suburb: 'Ipswich', state: 'QLD' },
    { pickup: 'allowed', suburb: 'Eagle Farm', state: 'QLD', method: 'buynow', quantity: 12, shipping: [{ label: 'Courier Australia-wide', cost: 25 }, { label: 'Local', cost: 0 }], ship_arrange: true },
    { pickup: 'none', method: 'buynow', quantity: '3', ship_per: 'order', shipping: [{ label: 'Courier Australia-wide', cost: 12.5 }] },
    { pickup: 'none', method: 'buynow', quantity: 1, ship_per: 'order', shipping: [{ label: 'Courier Australia-wide', cost: 12.5 }] },
    { pickup: 'allowed', suburb: 'Fortitude Valley', state: 'QLD' }, { pickup: 'must', suburb: 'Ipswich', state: 'QLD' }, { pickup: 'must' }, { pickup: 'none' },
    { pickup: 'none', shipping: [{ label: 'Brisbane metro', cost: 0 }, { label: 'Anywhere in QLD', cost: 149.5 }, { label: 'x', cost: 10 }, { label: 'Interstate', cost: 1200 }], ship_arrange: true },
    { pickup: 'allowed', state: 'WA', shipping: [{ label: 'Perth', cost: '45' }, { label: 'Too far', cost: 25000 }] }, { pickup: null, suburb: 'Hobart' }, {},
    // combined shipping, a shipping template's (migration 92): each item's or the order's like the costs, free, and none without costs
    { pickup: 'allowed', suburb: 'Eagle Farm', state: 'QLD', method: 'buynow', quantity: 12, shipping: [{ label: 'Courier Australia-wide', cost: 15 }], ship_combine: 2, ship_arrange: true },
    { pickup: 'none', method: 'buynow', quantity: 3, ship_per: 'order', shipping: [{ label: 'Courier Australia-wide', cost: 12.5 }], ship_combine: '3.5' },
    { pickup: 'allowed', suburb: 'Ipswich', state: 'QLD', shipping: [{ label: 'Courier Australia-wide', cost: 15 }], ship_combine: 0 },
    { pickup: 'none', ship_free: true, ship_combine: 2 }, { pickup: 'must', shipping: [{ label: 'Courier', cost: 5 }], ship_combine: 2 },
    // delivery times, a shipping template's (migration 93): each shipped way's, and how quickly it's sent on the seller's clock
    { pickup: 'allowed', suburb: 'Eagle Farm', state: 'QLD', shipping: [{ label: 'Courier Australia-wide', cost: 15 }, { label: 'Brisbane metro', cost: 8 }],
      ship_combine: 2, ship_handling: 2, ship_cutoff: '14:00', ship_times: ['2-5', '1'] },
    { pickup: 'none', state: 'WA', ship_free: true, ship_handling: 0, ship_cutoff: '12:30', ship_times: ['1-3'] },
    { pickup: 'none', state: 'NSW', shipping: [{ label: 'Courier', cost: 10 }], ship_arrange: true, ship_handling: 1, ship_cutoff: null, ship_times: ['3-7'] },
    { pickup: 'allowed', state: 'VIC', shipping: [{ label: 'Courier', cost: 10 }], ship_handling: null, ship_times: ['3-7'] },
    { pickup: 'must', state: 'SA', ship_handling: 2, ship_cutoff: '14:00', ship_times: ['3-7'] },
    // shipping by destination (migration 94): a cost for one state says so; Australia-wide, a bad one or none says nothing
    { pickup: 'none', state: 'QLD', shipping: [{ label: 'Courier', cost: 18, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }, { label: 'Darwin', cost: 30, to: 'nt' },
      { label: 'Post', cost: 9, to: 'Perth' }], ship_handling: 1, ship_cutoff: '15:00', ship_times: ['3-7', '1', '5-10', '2-5'] },
  ].map((l) => ({ lot: l, zone: ZONE[String(l.state || '').toUpperCase()] || ZONE.QLD, out: deliveryLines(l) })),
  // a search result's shipping lines for where the buyer's delivering to (shipping.ts, migration 94), as the reference site's cards
  cardShipping: (() => {
    const COSTS = [{ label: 'Courier', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }];
    const L = (o = {}) => ({ status: 'live', pickup: 'allowed', ship_free: false, shipping: COSTS, ship_arrange: false, ship_handling: 2, ship_times: ['2-5', '1-2'], ...o });
    return [
      [L(), null], [L(), 'QLD'], [L(), 'nsw'], [L(), 'AU'], [L({ shipping: [COSTS[0]], ship_times: ['2-5'] }), null], [L({ ship_free: true, shipping: [], ship_times: ['1-3'] }), 'VIC'],
      [L({ ship_free: true, shipping: [], ship_handling: null, ship_times: null }), null], [L({ shipping: [{ label: 'Own courier', cost: 20 }], ship_handling: null, ship_times: null }), 'VIC'],
      [L({ shipping: [COSTS[1]], ship_times: ['1-2'] }), 'VIC'], [L({ shipping: [{ label: 'Darwin courier', cost: 9.5, to: 'NT' }], ship_times: ['1'] }), 'NT'],
      [L({ shipping: [{ label: 'Courier', cost: 0, to: 'AU' }], ship_handling: 0, ship_times: ['1'] }), 'WA'], [L({ shipping: [], ship_arrange: true }), 'QLD'],
      [L({ pickup: 'must', shipping: [] }), 'QLD'], [L({ status: 'sold' }), 'QLD'], [L({ shipping: [{ label: 'A', cost: 12, to: 'QLD' }, { label: 'B', cost: 12, to: 'AU' }], ship_times: ['1', '7-15'] }), 'QLD'],
      [L({ ship_handling: '3', ship_times: ['2-5', 'soon'] }), 'QLD'], [L({ shipping: [{ label: 'Bad', cost: 'x', to: 'QLD' }, { label: 'Good', cost: 14, to: 'qld' }], ship_times: null }), 'QLD'],
      [null, 'QLD'],
    ].map(([lot, state]) => { const x = cardShipping(lot, state); return { lot, state, out: x ? { line: x.line, eta: x.eta, free: x.free } : null }; });
  })(),
  // a shipping template as a listing on it reads, its delivery times by the rows on the page, and the sentences that count
  templateLines: [
    { name: 'Courier parcel', pickup: 'allowed', ship_free: false, ship_arrange: false, ship_per: 'item', combine: 2, shipping: [{ label: 'Courier Australia-wide', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }],
      handling: 2, cutoff: '14:00', times: ['2-5', '1-2'] },
    { name: 'Pallet', pickup: 'none', ship_free: false, ship_arrange: true, ship_per: 'order', combine: null, shipping: [{ label: 'Freight', cost: 149.5, to: 'AU' }], handling: 1, cutoff: '09:30', times: ['5-10'] },
    { name: 'Free', pickup: 'allowed', ship_free: true, ship_arrange: false, ship_per: 'item', combine: null, shipping: [], handling: 0, cutoff: '12:00', times: ['1-3'] },
    { name: 'Pick-up', pickup: 'must', ship_free: false, ship_arrange: false, ship_per: 'order', combine: null, shipping: [{ label: 'Left over', cost: 5, to: 'AU' }], handling: null, cutoff: null, times: null },
    { name: 'Later', pickup: 'allowed', ship_free: false, ship_arrange: true, ship_per: 'item', combine: null, shipping: [], handling: null, cutoff: '12:00', times: [] },
    { name: 'Old', pickup: 'allowed', ship_free: false, ship_arrange: false, ship_per: 'item', combine: 0, shipping: [{ label: 'Post', cost: 0 }], handling: null, cutoff: null, times: null },
  ].map((t, i) => { const state = i ? 'QLD' : 'WA'; return { t, zone: ZONE[state], out: templateLines(t, state) }; }),
  timeRows: [{ ship_free: true, shipping: [], times: [] }, { ship_free: true, shipping: [{ label: 'x', cost: 1 }, { label: 'y', cost: 2 }], times: ['1', '2-5'] }, { ship_free: false, shipping: [{ label: '', cost: 0 }, { label: 'Post', cost: 9 }], times: ['1'] },
    { ship_free: false, shipping: [], times: ['1'] }, { ship_free: false, shipping: [{ label: 'Post', cost: 9 }], times: ['1', '2-5'] }].map((t) => ({ t, out: timeRows(t) })),
  templateCounts: {
    ...Object.fromEntries(['on', 'removeAsk', 'deleted', 'useGo'].map((k) => [k, [0, 1, 2, 41, 1234].map((n) => ({ n, out: TEMPLATES_PAGE[k](n) }))])),
    ...Object.fromEntries(['saved', 'used'].map((k) => [k, [[0, 0], [1, 0], [3, 0], [0, 1], [2, 1], [1234, 2]].map(([n, kept]) => ({ n, kept, out: TEMPLATES_PAGE[k](n, kept) }))])),
  },
  // paying a listing fee: on the business's monthly account, and the line while a dealer package covers it
  accountPay: [[49, 2000], [19.5, 12.25], [1249, 0], [59, -30]].map(([due, room]) => ({ due, room, go: ACCOUNT_PAY.go(due, false), goLive: ACCOUNT_PAY.go(due, true), full: ACCOUNT_PAY.full(room), edit: ACCOUNT_PAY.edit(due) })),
  coveredLine: [['premium', 12, 25, true], ['lite', 0, 10, true], ['ultimate', 1, 500, false], ['nope', 3, 10, false], ['standard', null, null, true]].map(([tier, used, limit, now]) =>
    ({ tier, used, limit, now, out: coveredLine(tier, used, limit, now) })),
  // where a shipping option delivers to, in words, and whether an address fits it (migration 94)
  shipPlace: [...SHIP_DESTS, 'nsw', ' qld ', 'XX', null].map((code) => ({ code, place: shipPlace(code), name: shipDestName(code), only: destOnly(code) })),
  reach: [[{ kind: 'ship', to: 'QLD' }, 'NSW'], [{ kind: 'ship', to: 'QLD' }, 'qld'], [{ kind: 'ship', to: 'AU' }, 'WA'], [{ kind: 'ship' }, 'WA'], [{ kind: 'free', to: 'QLD' }, 'WA'],
    [{ kind: 'ship', to: 'ACT' }, null], [null, 'QLD']].map(([choice, state]) => ({ choice, state, out: reachProblem(choice, state) })),
  // a shipping cost in its box
  costText: [15, 8.5, 0, 12.95, 1234.5, 0.1, null].map((cost) => ({ cost, out: costText(cost) })),
  // delivery times and sending it (shipping.ts, migration 93): how quickly it's sent, the estimated delivery, the day it's
  // to be sent by, and how it was sent
  dispatch: [[2, '14:00', 'QLD'], [1, '09:30', 'WA'], [0, '12:00', 'NSW'], [0, null, 'TAS'], [10, '21:00', null], [null, '14:00', 'QLD'], ['3', '00:00', 'SA']]
    .map(([handling, cutoff, state]) => ({ handling, cutoff, state, zone: ZONE[String(state || '').toUpperCase()] || ZONE.QLD, out: dispatchLine(handling, cutoff, state) })),
  arrive: [['2026-12-29', '2027-01-04'], ['2026-12-24', '2026-12-24'], ['2026-12-24', null], null, ['2026-02-30', '2026-03-02']].map((arrive) => ({ arrive, out: arriveLine(arrive) })),
  // (and where it's up to, migration 95: due today, or late with what to do now)
  sendBy: [['2026-12-23', true], ['2026-12-23', false], [null, true], ['nope', false], ['2026-12-23', true, 'due'], ['2026-12-23', true, 'today'], ['2026-12-23', false, 'today'],
    ['2026-12-23', true, 'late'], ['2026-12-23', false, 'late'], ['2026-12-23', false, 'sent'], [null, true, 'late']]
    .map(([day, seller, state]) => ({ day, seller, state: state ?? null, out: sendByLine(day, seller, state) })),
  // what's still to send on My listings (migration 95): late, then due today, then by its day; a Buy Now only listing's
  // purchases each once
  toSend: [[
    { id: 1, title: 'Alternator', method: 'buynow', sales: [{ sale: { invoice: 'a', ref: 'TB-3', quantity: 2, send_state: 'due', send_by: '2026-12-30' } },
      { sale: { invoice: 'b', ref: 'TB-2', quantity: 1, send_state: 'sent', send_by: '2026-12-22' } }, { sale: null }],
      sale: { invoice: 'a', ref: 'TB-3', quantity: 2, send_state: 'due', send_by: '2026-12-30' } },
    { id: 2, title: 'Spotlights', sale: { invoice: 'c', ref: 'TB-5', quantity: 1, send_state: 'late', send_by: '2026-12-21' } },
    { id: 3, title: 'Horn', sale: { invoice: 'd', ref: 'TB-6', quantity: 1, send_state: 'today', send_by: '2026-12-23' } },
    { id: 4, title: 'Wheel nuts', sale: { invoice: 'e', ref: 'TB-7', quantity: 1, send_state: 'due', send_by: '2026-12-24' } },
    { id: 5, title: 'Wheel studs', sale: { invoice: 'h', ref: 'TB-4', quantity: 1, send_state: 'due', send_by: '2026-12-24' } },
    { id: 6, title: 'Picked up', sale: { invoice: 'f', ref: 'TB-8', quantity: 1, send_state: null, send_by: null } },
    { id: 7, title: 'No day', sale: { invoice: 'g', ref: 'TB-9', quantity: 1, send_state: 'due', send_by: null } },
    { id: 8, title: 'Nothing yet', sale: null },
  ], [], [
    // a courier's coming for it (migration 162): its line, and never late until the courier is
    { id: 1, title: 'Alternator', sale: { invoice: 'a', ref: 'TB-1', quantity: 1, send_state: 'late', send_by: '2026-12-21', courier: { status: 'booked', missed: false, line: 'Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.' } } },
    { id: 2, title: 'Spotlights', sale: { invoice: 'b', ref: 'TB-2', quantity: 1, send_state: 'today', send_by: '2026-12-23', courier: { status: 'booked', missed: true, line: "Swift Couriers was due to pick it up on Tuesday 22 December, and hasn't scanned it yet." } } },
    { id: 3, title: 'Horn', sale: { invoice: 'c', ref: 'TB-3', quantity: 1, send_state: 'late', send_by: '2026-12-22', courier: { status: 'cancelled', line: 'You cancelled the courier. What you paid is going back the way you paid it.' } } },
    { id: 4, title: 'Wheel nuts', sale: { invoice: 'd', ref: 'TB-4', quantity: 2, send_state: 'due', send_by: '2026-12-24', courier: { status: 'waiting', line: "We're booking it with Swift Couriers now." } } },
  ]].map((rows) => ({ rows, out: toSendList(rows) })),
  // cancelling one that isn't sent (migration 96): from when, or now, to the buyer and the seller; who cancelled it; the refund
  cancelLine: [['2027-01-12', false, false], ['2027-01-12', true, false], ['2027-01-12', false, true], [null, true, true], [null, false, false], ['2027-02-30', false, true]]
    .map(([from, can, seller]) => ({ from, can, seller, out: cancelLine(from, can, seller) })),
  cancelledLine: [['2027-01-12', 'buyer', false], ['2027-01-12', 'buyer', true], ['2027-01-12', 'staff', false], ['2027-01-12', 'seller', false], ['2027-01-12', 'seller', true], [null, null, true], ['nope', 'buyer', false],
    // a sale that fell through (migration 142): agreed, or the seller told us and the buyer didn't answer, or our team's
    ['2027-01-12', 'seller', true, 'agreed'], ['2027-01-12', 'seller', false, 'agreed'], ['2027-01-12', 'staff', false, 'agreed'], ['2027-01-12', 'seller', true, 'buyer_default'],
    ['2027-01-12', 'seller', false, 'fell_through'], ['2027-01-12', 'staff', true, 'buyer_default'], [null, 'seller', false, 'not_sent']]
    .map(([day, by, seller, reason]) => ({ day, by, seller, reason: reason ?? null, out: cancelledLine(day, by, seller, reason ?? null) })),
  refundLine: [[150, null, true], [52.5, null, false], [150, '2027-01-14', true], [150, '2027-01-14', false], [null, null, false], [0, null, true]]
    .map(([total, day, seller]) => ({ total, day, seller, out: refundLine(total, day, seller) })),
  // a sale that falls through (migration 142): a moment on Brisbane's clock, the seller's line, the buyer's lines (and
  // whether their answer is wanted), the seller's choices, and a note's problem
  brisbaneWhen: ['2026-12-28T15:27:00Z', '2026-12-29T02:00:00Z', '2026-12-31T14:30:00Z', '2027-06-30T13:59:00Z', null, 'nope'].map((iso) => ({ iso, out: brisbaneWhen(iso) })),
  fellThroughSellerLine: [
    { status: 'open', reason: 'no_pay', paid: false, auto_at: '2026-12-29T02:00:00Z', answer: null, staff_at: null },
    { status: 'open', reason: 'agreed', paid: true, auto_at: null, answer: null, staff_at: '2027-01-02T00:00:00Z' },
    { status: 'open', reason: 'agreed', paid: true, auto_at: null, answer: null, staff_at: '2026-12-20T00:00:00Z' },
    { status: 'open', reason: 'pulled_out', paid: false, auto_at: '2026-12-29T02:00:00Z', answer: 'going_ahead', staff_at: null },
    { status: 'rejected', reason: 'no_pay', decision_note: 'Cal has paid since' }, { status: 'rejected', reason: 'no_pay', decision_note: 'They paid!' },
    { status: 'rejected', reason: 'no_pay', decision_note: null }, { status: 'withdrawn', reason: 'other' }, { status: 'approved', reason: 'agreed' }, null,
    { status: 'rejected', reason: 'no_pay', how: 'paid', decision_note: 'The seller confirmed the payment' },
  ].map((v) => ({ v, now: '2026-12-26T00:00:00Z', out: fellThroughSellerLine(v, Date.parse('2026-12-26T00:00:00Z')) })),
  fellThroughBuyerLines: [
    [{ status: 'open', reason: 'no_pay', note: 'Nothing in my account', paid: false, auto_at: '2026-12-29T02:00:00Z', answer: null, staff_at: null }, 200],
    [{ status: 'open', reason: 'agreed', note: 'We talked: they found another one.', paid: true, auto_at: null, answer: null, staff_at: '2027-01-02T00:00:00Z' }, 212.5],
    [{ status: 'open', reason: 'agreed', note: null, paid: true, auto_at: null, answer: null, staff_at: '2026-12-20T00:00:00Z' }, 200],
    [{ status: 'open', reason: 'no_contact', note: null, paid: false, auto_at: '2026-12-29T02:00:00Z', answer: 'going_ahead', staff_at: null }, 50],
    [{ status: 'open', reason: 'mystery', note: 'Why?', paid: false, auto_at: '2026-12-29T02:00:00Z', answer: null, staff_at: null }, 50],
    [{ status: 'rejected', reason: 'agreed', decision_note: 'Cal has paid since' }, 1], [{ status: 'withdrawn', reason: 'other' }, 1], [{ status: 'approved', reason: 'no_pay' }, 1], [null, 1],
    [{ status: 'rejected', reason: 'no_pay', how: 'paid', decision_note: 'The seller confirmed the payment' }, 1],
  ].map(([v, total]) => ({ v, total, now: '2026-12-26T00:00:00Z', out: fellThroughBuyerLines(v, total, Date.parse('2026-12-26T00:00:00Z')) })),
  fellThroughCancelledLine: [
    [{ status: 'approved', how: 'agreed' }, '2027-01-12', true], [{ status: 'approved', how: 'agreed' }, '2027-01-12', false],
    [{ status: 'approved', how: 'no_answer' }, '2027-01-12', true], [{ status: 'approved', how: 'no_answer' }, '2027-01-12', false],
    [{ status: 'approved', how: 'closed', decision_note: null }, '2027-01-12', true], [{ status: 'approved', how: 'closed', decision_note: null }, '2027-01-12', false],
    [{ status: 'approved', how: 'staff', decision_note: 'Cal never paid' }, '2027-01-12', true], [{ status: 'approved', how: 'staff', decision_note: 'They agreed by phone.' }, null, false],
    [{ status: 'approved', how: 'staff', decision_note: null }, 'nope', true], [{ status: 'open', how: null }, '2027-01-12', true], [{ status: 'rejected', how: 'staff' }, '2027-01-12', false], [null, '2027-01-12', true],
  ].map(([v, day, seller]) => ({ v, day, seller, out: fellThroughCancelledLine(v, day, seller) })),
  fellThroughChoices: [
    { until: '2027-02-08T00:00:00Z', late: false, paid: false, reasons: [{ reason: 'no_contact', from: '2026-12-29T02:00:00Z' }, { reason: 'no_pay', from: null }, { reason: 'pulled_out', from: null },
      { reason: 'agreed', from: null }, { reason: 'other', from: null }] },
    { until: '2027-02-08T00:00:00Z', late: false, paid: true, reasons: [{ reason: 'agreed', from: null }] }, { until: '2027-02-08T00:00:00Z', late: true, paid: false, reasons: [] }, null,
  ].map((o) => ({ o, out: fellThroughChoices(o, FAILED_SALE_REASONS) })),
  fellThroughNoteProblem: [['', 0], ['', 5], ['ok', 5], ['Paid on Friday', 5], ['x'.repeat(1001), 0], ['  pad  ', 5]].map(([note, min]) => ({ note, min, out: fellThroughNoteProblem(note, min) })),
  // price tests (migration 145): the plan picker's line about a member's test prices, and the usual price beside one
  priceTestLine: [
    { lower: true, higher: false, until: null, untilWords: null, told: null, toldWords: null },
    { lower: false, higher: true, until: '2027-01-09', untilWords: 'Saturday 9 January 2027', told: '2026-12-26', toldWords: 'Saturday 26 December 2026' },
    { lower: true, higher: true, until: '2027-01-09', untilWords: 'Saturday 9 January 2027', told: '2026-12-26', toldWords: 'Saturday 26 December 2026' },
    { lower: false, higher: false, until: null, untilWords: null, told: null, toldWords: null }, null,
  ].map((t) => ({ t, out: priceTestLine(t) })),
  usualLine: [[29, 39], [79, 69], [39, 39], [0.81, 0.45], [19, null], [1299, 1349], [39.004, 39]].map(([price, usual]) => ({ price, usual, out: usualLine(price, usual) })),
  // a cash-out that waits three days after how its member logs in was changed, or that we're checking (migration 181)
  cashoutLines: [
    null, {}, { wait_until: '2027-01-05T05:15:00Z', wait_why: 'reset' }, { wait_until: '2027-01-05T05:15:00Z', wait_why: 'email', held: false },
    { wait_until: '2027-01-05T14:00:00Z', wait_why: 'step', held: true }, { wait_until: '2027-01-02T02:00:00Z', wait_why: 'locked' }, { wait_until: '2027-01-04T13:59:00Z', wait_why: 'locked' },
    { wait_until: '2027-01-04T22:30:00Z', wait_why: 'something new' }, { wait_until: null, wait_why: null, held: true },
  ].map((w) => ({ w, now: '2027-01-02T03:00:00Z', out: cashoutLines(w, Date.parse('2027-01-02T03:00:00Z')) })),
  // the account a buyer pays into, when it's changed since they bought it, or we've put back one a thief changed
  accountNote: [null, {}, { changed_day: null, put_back: false }, { changed_day: '2026-12-29', put_back: false }, { changed_day: '2026-12-29', put_back: true }, { changed_day: null, put_back: false, gone: true }]
    .map((pay) => ({ pay, out: accountNote(pay) })),
  // refunds of our fees (migration 142): where each went, where it's written down, and why
  refundLines: [
    { to: 'card', status: 'done', note: 'AN-00018', receipt: null, invoice: null, why: "The Home page spot didn't show" },
    { to: 'card', status: 'pending', note: null, receipt: null, invoice: null, why: 'Our mistake.' },
    { to: 'balance', status: 'done', note: null, receipt: '2026-12', invoice: null, why: 'Fee waived' },
    { to: 'account', status: 'done', note: null, receipt: null, invoice: 'INV-00012', why: 'Partly our mistake!' },
    { to: 'card', status: 'failed', note: null, receipt: null, invoice: null, why: 'x' }, { to: 'account', status: 'done', note: null, receipt: null, invoice: null, why: 'Not yet' },
  ].map((r) => ({ r, where: refundWhere(r), paper: refundPaper(r), why: refundWhy(r.why) })),
  // a purchase's or a sale's dispute report (migration 96): open, to either side, or closed with how it ended
  disputeLine: [[{ status: 'open', reason: 'cant_arrange', day: '2027-01-12' }, false], [{ status: 'open', reason: 'faulty', day: '2027-01-12' }, false],
    [{ status: 'open', reason: 'no_refund', day: null }, false], [{ status: 'open', reason: 'not_arrived', day: '2027-01-12' }, true],
    [{ status: 'open', reason: 'nonsense', day: '2027-01-12' }, true], [{ status: 'closed', outcome: 'refunded', day: '2027-01-12', closed_day: '2027-01-15' }, true],
    [{ status: 'closed', outcome: 'unresolved', day: '2027-01-12', closed_day: null }, false], [null, false]]
    .map(([d, seller]) => ({ dispute: d, seller, out: disputeLine(d, seller) })),
  // a dispute report on its own screens (disputes.ts): when something was said (Brisbane's clock), why a reason can't be
  // chosen yet, who said something, who the other person is, and the sale as it's shown
  disputeWhen: ['2026-12-21T23:14:00Z', '2026-12-31T14:00:00Z', '2027-01-01T02:05:00Z', '2026-06-30T13:59:59Z', 'nope', ''].map((iso) => ({ iso, out: disputeWhen(iso) })),
  reasonWhy: ["from Tuesday 29 December, 7 days after you paid, if it hasn't arrived", 'it was more than 30 days ago.', 'choose another?', '', null].map((problem) => ({ problem, out: reasonWhy(problem) })),
  disputeFrom: [{ role: 'buyer', mine: true }, { role: 'buyer', mine: false, to: 'both' }, { role: 'seller', mine: false, to: 'both' }, { role: 'staff', mine: false, to: 'both' },
    { role: 'staff', mine: false, to: 'buyer' }, { role: 'staff', mine: false, to: 'seller' },
    { role: 'staff', mine: true, to: 'seller' }].map((m) => ({ m, out: disputeFrom(m) })),
  partyName: [{ name: 'Tia Template', company: null }, { name: 'Wes Ward', company: 'Westside Trucks Pty Ltd' }, { name: null, company: 'Westside Trucks Pty Ltd' }, { name: '', company: '' }, null]
    .map((p) => ({ p, out: partyName(p) })),
  disputeFacts: [
    [{ total: 215, delivery: 'Courier Australia-wide', kind: 'ship', status: 'paid', paid_at: '2026-12-14T23:14:00Z', sent_at: null }, false],
    [{ total: 215.5, delivery: 'Courier Australia-wide', kind: 'ship', status: 'paid', paid_at: null, buyer_says_paid_at: '2026-12-13T01:00:00Z', sent_at: '2026-12-16T04:30:00Z', sent_courier: 'Australia Post', sent_number: '33ABC1234' }, true],
    [{ total: 90, delivery: 'Pick-up from Ipswich, QLD', kind: 'pickup', status: 'deposit_paid', paid_at: null, buyer_says_paid_at: null }, false],
    [{ total: 1200, delivery: null, kind: 'free', status: 'cancelled', paid_at: '2026-12-01T00:00:00Z', sent_at: null, cancelled_by: 'buyer', seller_refunded_at: '2026-12-20T02:00:00Z' }, true],
    [{ total: 1200, delivery: null, kind: null, status: 'cancelled', paid_at: 'nope', cancelled_by: 'staff', seller_refunded_at: null }, false],
  ].map(([sale, seller]) => ({ sale, seller, out: disputeFacts(sale, seller).map(([label, says]) => ({ label, says })) })),
  tracking: [['Australia Post', '33ABC1234'], [null, 'CP123'], ['Couriers Please', null], [null, null], ['  ', '  ']].map(([courier, number]) => ({ courier, number, out: trackingLine(courier, number) })),
  shipTimes: SHIP_TIMES.map(([key, label]) => ({ key, label })),
  payment: [{ pay_methods: ['bank', 'payid', 'cash'] }, { pay_methods: [] }, {}, { pay_methods: ['other'], pay_note: 'Bank cheque only' }, { pay_methods: ['other'] }, { pay_methods: ['cash', 'nope'] }]
    .map((l) => ({ lot: l, out: paymentLines(l) })),
  comment: ['', 'ok', 'Great buyer', '  Great    buyer  ', 'x'.repeat(281), 'x'.repeat(280), 'Call me on 0412 345 678', 'see www.example.com', 'tia@example.com',
    'Paid in 2 days', 'Paid on 12/12/2026 at 10am'].map((t) => ({ text: t, out: commentProblem(t) })),
  summary: [null, { positive: 0, neutral: 0, negative: 0, total: 0, percent: null }, { positive: 52, neutral: 1, negative: 1, total: 54, percent: 98.1 },
    { positive: 0, neutral: 2, negative: 0, total: 2, percent: null }, { positive: 3, neutral: 0, negative: 0, total: 3, percent: 100 }].map((s) => ({ summary: s, out: summaryLine(s) })),
  since: [null, '2026-12-01T00:00:00Z', '2026-11-30T14:00:00Z', '2020-01-15T03:00:00+10:00'].map((iso) => ({ iso, out: sinceLine(iso) })),
  // personal and business memberships (memberWords.ts, migration 87): My Tyrebiter's line, Brisbane's day, and List an item's
  // whether a date of birth's asked for again: only when it's another name (migration 183)
  sameName: [['Mel', 'mel'], ['Mel ', 'Mel'], ["O'Brien", 'OBRIEN'], ['Anne-Marie', 'Anne Marie'], ['Mel', 'Mell'], ['', ''], [null, ''], ['Zoë', 'zoë'], ['Zoë', 'Zoe']]
    .map(([a, b]) => ({ a, b, out: sameName(a, b) })),
  newName: [[null, 'Mel', 'Motors'], [{ details_done: false, first_name: 'Mel', last_name: 'Motors' }, 'Mal', 'Motors'], [{ details_done: true, first_name: 'Mel', last_name: 'Motors' }, 'Mel ', 'motors'],
    [{ details_done: true, first_name: 'Mel', last_name: 'Motors' }, 'Mel', 'Married'], [{ details_done: true, first_name: 'Mel', last_name: 'Motors' }, '', 'Motors'], [{ details_done: true, first_name: null, last_name: null }, 'Mel', 'Motors']]
    .map(([p, first, last]) => ({ p, first, last, out: newName(p, first, last) })),
  membershipLine: [['personal', null], ['personal', '2026-05-01T00:00:00Z'], ['business', '2026-12-20T14:30:00Z'], ['business', '2026-01-31T15:00:00Z'], ['business', null]]
    .map(([membership, since]) => ({ membership, since, out: membershipLine(membership, since) })),
  sellingAsLine: ['Mel Motors Pty Ltd', null, ''].map((name) => ({ name, out: sellingAsLine(name) })),
  // 360° spins (spins.ts, migration 88): the viewer's step, the picture a drag turns to, and how far round it is
  spinStep: [[390, 36], [900, 36], [320, 72], [1440, 12], [0, 36], [390, 0], [100, 72]].map(([width, count]) => ({ width, count, out: spinStep(width, count) })),
  spinFrame: [[0, 0, 13.5, 36, false], [0, 14, 13.5, 36, false], [0, -14, 13.5, 36, false], [0, 14, 13.5, 36, true], [35, -20, 13.5, 36, false],
    [5, 486, 13.5, 36, false], [5, -486, 13.5, 36, true], [10, 6.7, 13.5, 36, false], [10, 6.8, 13.5, 36, false], [3, 100, 0, 12, false], [0, 50, 10, 0, false], [71, 1000, 4, 72, true]]
    .map(([start, dx, step, count, reverse]) => ({ start, dx, step, count, reverse, out: spinFrame(start, dx, step, count, reverse) })),
  spinAngle: [[0, 36], [9, 36], [35, 36], [36, 36], [-1, 36], [5, 24], [7, 0]].map(([frame, count]) => ({ frame, count, out: spinAngle(frame, count) })),
  // 360° spins of the inside (insides.ts, migration 136): where it starts, a drag, a pinch, a turn, how far round, in words, and how far it reaches
  insideStart: [0, 90, 359, 360, -30, 725.5].map((heading) => ({ heading, out: insideStart(heading) })),
  insideDrag: [[{ yaw: 0, pitch: 0, fov: 75 }, 100, 0, 390, 700], [{ yaw: 10, pitch: 0, fov: 75 }, -390, 0, 390, 700], [{ yaw: 350, pitch: 20, fov: 60 }, 0, 600, 1200, 800],
    [{ yaw: 180, pitch: -80, fov: 40 }, 25.5, -300, 900, 600], [{ yaw: 0, pitch: 0, fov: 100 }, 1, 1, 0, 0]]
    .map(([from, dx, dy, width, height]) => ({ from, dx, dy, width, height, out: insideDrag(from, dx, dy, width, height) })),
  insideZoom: [[{ yaw: 45, pitch: 10, fov: 75 }, 1.5], [{ yaw: 45, pitch: 10, fov: 75 }, 0.5], [{ yaw: 45, pitch: 10, fov: 75 }, 3], [{ yaw: 45, pitch: 10, fov: 75 }, 0]]
    .map(([from, factor]) => ({ from, factor, out: insideZoom(from, factor) })),
  insideTurn: [[{ yaw: 0, pitch: 0, fov: 75 }, -10, 0], [{ yaw: 355, pitch: 80, fov: 75 }, 10, 10], [{ yaw: 90, pitch: -80, fov: 50 }, 30, -10]]
    .map(([from, yaw, pitch]) => ({ from, yaw, pitch, out: insideTurn(from, yaw, pitch) })),
  insideAngle: [0, 89.4, 89.5, 359.6, -0.4, -90, 720].map((yaw) => ({ yaw, out: insideAngle(yaw) })),
  insideFacing: [[90, 90], [120, 90], [10, 350], [270, 0], [180.2, 0]].map(([yaw, heading]) => ({ yaw, heading, out: insideFacing(yaw, heading) })),
  insideFacingLine: [0, 1, 90, 179, 180, 181, 270, 359, 360].map((facing) => ({ facing, out: insideFacingLine(facing) })),
  insideFocal: [[75, 390, 700], [75, 1200, 800], [40, 800, 800], [100, 0, 0], [200, 600, 300]].map(([fov, width, height]) => ({ fov, width, height, out: insideFocal(fov, width, height) })),
  // hotspots (spinSpots.ts and insides.ts, migration 144): how many pictures on one is the shorter way round, where one on
  // the outside is on a picture (between its places, or not on it), and where one inside shows in a view (or not)
  spotOffset: [[30, 32, 36], [30, 2, 36], [2, 30, 36], [0, 18, 36], [0, 19, 36], [5, 5, 36], [10, 4, 0], [71, 0, 72]]
    .map(([from, at, frames]) => ({ from, at, frames, out: spotOffset(from, at, frames) })),
  spotAt: [[30, [{ d: -2, x: 0.4, y: 0.6 }, { d: 0, x: 0.5, y: 0.55 }, { d: 2, x: 0.6123, y: 0.5 }], 30, 36],
    [30, [{ d: -2, x: 0.4, y: 0.6 }, { d: 0, x: 0.5, y: 0.55 }, { d: 2, x: 0.6123, y: 0.5 }], 31, 36],
    [30, [{ d: -2, x: 0.4, y: 0.6 }, { d: 0, x: 0.5, y: 0.55 }, { d: 2, x: 0.6123, y: 0.5 }], 29, 36],
    [30, [{ d: -2, x: 0.4, y: 0.6 }, { d: 0, x: 0.5, y: 0.55 }, { d: 2, x: 0.6123, y: 0.5 }], 33, 36],
    [35, [{ d: 0, x: 0.2, y: 0.3 }, { d: 3, x: 0.5, y: 0.3 }], 1, 36], [35, [{ d: 0, x: 0.2, y: 0.3 }, { d: 3, x: 0.5, y: 0.3 }], 2, 36],
    [0, [{ d: 0, x: 0.33335, y: 0.66665 }], 0, 12], [0, [{ d: 0, x: 0.5, y: 0.5 }], 1, 12], [4, [{ d: 3, x: 0.2, y: 0.2 }, { d: 0, x: 0.8, y: 0.8 }], 6, 24],
    [null, [{ d: 0, x: 0.5, y: 0.5 }], 0, 36], [0, [], 0, 36], [0, [{ d: 0, x: 0.5, y: 0.5 }], 0, 0]]
    .map(([frame, track, at, frames]) => ({ frame, track, at, frames, out: spotAt({ frame, track }, at, frames) })),
  insideProject: [[0, 0, { yaw: 0, pitch: 0, fov: 75 }, 800, 600], [30, 10, { yaw: 0, pitch: 0, fov: 75 }, 800, 600], [330, -20.5, { yaw: 300, pitch: -10, fov: 60 }, 390, 700],
    [180, 0, { yaw: 0, pitch: 0, fov: 75 }, 800, 600], [90, 0, { yaw: 0, pitch: 0, fov: 75 }, 800, 600], [10, 80, { yaw: 10, pitch: 60, fov: 90 }, 600, 600],
    [355.5, 4, { yaw: 2, pitch: 0, fov: 40 }, 1200, 800], [0, 0, { yaw: 0, pitch: 0, fov: 75 }, 0, 0]]
    .map(([yaw, pitch, look, width, height]) => ({ yaw, pitch, look, width, height, out: insideProject(yaw, pitch, look, width, height) })),
  // taking a spin in the apps (spinCapture.ts, build 17): which way it's turned, how level it's held and how high it points
  ...(() => {
    const cos = Math.cos(0.2), sin = Math.sin(0.2), r6 = (n) => Math.round(n * 1e6) / 1e6 + 0;
    const sides = (x, y, z) => ({ x: r6(x), y: r6(y), z: r6(z) });
    const ups = [sides(1, 0, 0), sides(-1, 0, 0), sides(0, 1, 0), sides(0, 0, 1), sides(cos, sin, 0), sides(-9.81 * cos, 9.81 * sin, 0), sides(cos, 0, sin), sides(0.95, 0.05, -0.3), sides(0, 0, 0)];
    // a lap each way someone might walk it: how far round they are and the seconds since the last look, with any tilt, height or turn upright on the way
    const walk = (at, { n, seconds = 0.2, tilt = {}, tip = {}, upright = [] }) => {
      let lap = lapStart();
      const looks = [], takes = [], says = [];
      let done = null;
      for (let i = 0; i < n && done === null; i++) {
        const look = { at: r6(Math.round(at(i * seconds) * 1000) / 1000), tilt: tilt[i] ?? 0, tip: tip[i] ?? -5, wide: !upright.includes(i), seconds: i ? seconds : 0 };
        looks.push([look.at, look.tilt, look.tip, look.wide ? 1 : 0]);
        const step = lapStep(lap, look);
        lap = step.lap;
        if (step.take !== null) takes.push([i, step.take]);
        if (says.at(-1)?.[1] !== step.hint) says.push([i, step.hint]);
        if (step.done) done = i;
      }
      return { seconds, looks, takes, says, done, enough: lapEnough(lap), part: r6(lapPart(lap)), pictures: lapPictures(lap) };
    };
    const over = (from, to, v) => Object.fromEntries(Array.from({ length: to - from }, (_, i) => [from + i, v]));
    return {
      spinTurned: ups.flatMap((up) => [sides(1.5, 0, 0), sides(0.2, -0.4, 0.9)].map((rate) => ({ rate, up, seconds: 0.5, out: turnedBy(rate, up, 0.5) }))),
      spinTilt: ups.flatMap((up) => [0, 90, 180, 270].map((screen) => ({ up, screen, out: tiltOf(up, screen) }))),
      spinTip: ups.map((up) => ({ up, out: tipOf(up) })),
      onItsSide: [[true, 0], [true, 45], [true, -45.1], [true, 90], [false, 0]].map(([wide, tilt]) => ({ wide, tilt, out: onItsSide(wide, tilt) })),
      lapWalks: [
        walk((t) => 8 * t, { n: 260 }),
        walk((t) => -8 * t, { n: 260 }),
        walk((t) => 7 * t + 1.6 * Math.sin(t * 3), { n: 300, tilt: { ...over(50, 58, 14), ...over(150, 152, -30) }, tip: over(80, 90, 9) }),
        walk((t) => 9 * t, { n: 330, tilt: over(40, 75, 25) }),
        walk((t) => (t < 40 ? 9 * t : 360 - 9 * (t - 40)), { n: 420, tilt: over(40, 75, 25) }),
        walk((t) => 45 * t, { n: 60 }),
        walk((t) => Math.min(8 * t, 327), { n: 215 }),
        walk((t) => Math.max(-8 * t, -327), { n: 215 }),
        walk((t) => 8 * t, { n: 130, upright: Array.from({ length: 20 }, (_, i) => 30 + i) }),
      ],
      timedTurns: [[7.5, 30], [9, 30], [20, 24], [45, 30], [90, 15], [10, 4]].map(([turn, fps]) => {
        let timed = timedStart();
        const dropped = [];
        for (let i = 0; i <= Math.round(turn * fps); i++) {
          const step = timedStep(timed, i / fps);
          dropped.push(...step.drop);
          timed = step.timed;
        }
        return { turn, fps, taken: timed.count, kept: timed.kept.length, dropped: dropped.length, every: timed.every, pictures: timedPictures(timed, turn) };
      }),
      spinJobs: (() => {
        const lots = [{ id: 7, stock_ref: 'AB-12' }, { id: 9, stock_ref: null }], wifi = { online: true, wifi: true, wifiOnly: false }, mobile = { online: true, wifi: false, wifiOnly: false };
        return [[{ lot: 9 }, wifi], [{ lot: 9, sent: true }, mobile], [{ lot: 9 }, { ...mobile, wifiOnly: true }], [{ lot: 9 }, { online: false, wifi: false, wifiOnly: true }], [{ lot: 9, stopped: true }, wifi],
          [{ stock: ' ab-12 ' }, mobile], [{ stock: 'ZZ-1' }, wifi], [{ stock: 'ZZ-1', stopped: true }, wifi], [{}, wifi]]
          .map(([job, now]) => { const j = { lot: null, stock: null, sent: false, stopped: false, ...job }, around = { ...now, lots }; return { job: j, around, out: spinJobState(j, around) }; });
      })(),
      stockProblem: ['', '  ', 'AB-12', 'x'.repeat(40), 'x'.repeat(41), ` ${'é'.repeat(40)} `].map((typed) => ({ typed, out: stockProblem(typed) })),
      spinMatches: ['', 'hilux', 'WU-10', '10720', '#10720', 'ranger', ' sr5 '].flatMap((text) => [{ id: 10720, title: '2019 Toyota HiLux SR5', stock_ref: 'wu-1041' }, { id: 8, title: 'Ranger XLT', stock_ref: null }]
        .map((listing) => ({ listing, text, out: spinMatches(listing, text) }))),
      spinLine: ['video', 'photos', 'app'].flatMap((source) => ['Sam Spinner', null].map((by) => ({ frames: 36, source, made_at: '2026-12-29T23:10:00Z', by }))).map((s) => ({ ...s, out: spinLine(s) })),
      insideLine: [{ made_at: '2026-12-24T15:00:00Z', by: 'Sam Spinner' }, { made_at: '2026-01-31T10:00:00Z', by: null }].map((i) => ({ ...i, out: insideLine(i) })),
      startingAt: [[5, 0], [5, 3], [1, 0]].map(([n, first]) => ({ n, first, out: startingAt(Array.from({ length: n }, (_, i) => i), first) })),
      spotsLine: [[0, 0], [2, 0], [0, 1], [12, 3]].map(([outside, inside]) => ({ outside, inside, out: SPOTS_PAGE.line(outside, inside) })),
      spotPlace: [[null, [], 40, 0.51234, 1.2, 36], [30, [{ d: 0, x: 0.5, y: 0.5 }], 32, 0.6, 0.5, 36], [30, [{ d: 0, x: 0.5, y: 0.5 }, { d: 2, x: 0.6, y: 0.5 }], 32, 0.7, 0.4, 36],
        [30, [{ d: 0, x: 0.5, y: 0.5 }], 4, 0.5, 0.5, 36], [30, [{ d: 0, x: 0.5, y: 0.5 }], 3, -0.1, 0.5, 36], [10, [-4, -2, 0, 2, 4].map((d) => ({ d, x: 0.5, y: 0.5 })), 11, 0.5, 0.5, 36],
        [10, [-4, -2, 0, 2, 4].map((d) => ({ d, x: 0.5, y: 0.5 })), 12, 0.25, 0.75, 36]]
        .map(([frame, track, at, x, y, frames]) => ({ frame, track, at, x, y, frames, out: spotPlace({ frame, track }, at, x, y, frames) })),
      insideAim: [[400, 300, { yaw: 0, pitch: 0, fov: 75 }, 800, 600], [0, 0, { yaw: 350, pitch: -10, fov: 60 }, 390, 700], [390, 700, { yaw: 120.5, pitch: 40, fov: 100 }, 390, 700], [10, 10, { yaw: 0, pitch: 80, fov: 90 }, 600, 600]]
        .map(([x, y, look, width, height]) => ({ x, y, look, width, height, out: insideAim(x, y, look, width, height) })),
      panoramaProblem: [[5376, 2688], [4096, 2048], [6720, 3360], [3840, 1920], [4000, 3000], [4000, 2030], [4040, 2000], [0, 0]].map(([width, height]) => ({ width, height, out: panoramaProblem(width, height) })),
      spotProblem: [['feature', 'Tow bar', ''], ['wear', 'Tow bar', ''], ['damage', ' x ', ''], ['damage', 'x'.repeat(61), ''], ['damage', 'Dent', 'y'.repeat(301)], ['feature', '  Alloy   wheels ', 'New in May']]
        .map(([kind, label, note]) => ({ kind, label, note, out: spotProblem({ kind, label, note }) })),
    };
  })(),
  // live chat (chatWords.ts, migration 137): a message as it's kept, what's wrong with one, when it was sent on the reader's
  // clock, who wrote it and how it ended as each side reads it, and a list's line
  scamLines: [['payid'], ['elsewhere', 'payid', 'code'], ['deposit', 'weather'], ['weather'], [], Object.keys(SCAM_SIGNS).reverse()].map((signs) => ({ signs, out: scamLines(signs) })),
  chatClean: ['  Is it still\tavailable?  ', 'a\r\nb\rc', 'a\n\n\n\nb', '\n\n hi \n\n', 'a\u0007b\u0000c\u007fd', 'a\n\u0007\n\nb', '', '   ', '😀 ok']
    .map((text) => ({ text, out: chatClean(text) })),
  chatProblem: ['', '  ', 'hi', 'x'.repeat(1000), 'x'.repeat(1001), '😀'.repeat(1000), '😀'.repeat(1001)].map((text) => ({ text, out: chatProblem(text) })),
  chatWhen: [['2026-12-25T04:04:00Z', 'Australia/Brisbane'], ['2026-12-24T23:30:00Z', 'Australia/Brisbane'], ['2026-12-24T05:00:00Z', 'Australia/Brisbane'],
    ['2026-12-20T01:15:00Z', 'Australia/Brisbane'], ['2025-12-20T01:15:00Z', 'Australia/Brisbane'], ['2026-12-24T14:30:00Z', 'Australia/Brisbane'],
    ['2026-12-24T14:30:00Z', 'Australia/Perth'], ['2026-12-25T04:04:00Z', 'Pacific/Auckland'], ['2026-12-25T00:00:00Z', 'Australia/Adelaide'], ['nope', 'Australia/Brisbane']]
    .map(([iso, zone]) => ({ iso, zone, now: '2026-12-25T05:00:00Z', out: chatWhen(iso, zone, Date.parse('2026-12-25T05:00:00Z')) })),
  chatFrom: [[{ from: 'buyer' }, 'buyer', 'Cal'], [{ from: 'team', name: 'Sam' }, 'buyer', null], [{ from: 'team', name: null }, 'buyer', null], [{ from: 'team', name: 'Sam' }, 'team', 'Cal'],
    [{ from: 'team', name: null }, 'team', 'Cal'], [{ from: 'buyer' }, 'team', 'Cal'], [{ from: 'buyer' }, 'team', null], [{ from: 'note' }, 'team', 'Cal']]
    .map(([m, side, buyer]) => ({ m, side, store: 'Westside Trucks', buyer, out: chatFrom(m, side, 'Westside Trucks', buyer) })),
  chatEndedLine: [['buyer', 'buyer', 'Cal'], ['buyer', 'team', 'Cal'], ['buyer', 'team', null], ['team', 'buyer', null], ['team', 'team', null], ['staff', 'buyer', null], ['idle', 'team', null], [null, 'buyer', null]]
    .map(([by, side, buyer]) => ({ by, side, store: 'Westside Trucks', buyer, out: chatEndedLine(by, side, 'Westside Trucks', buyer) })),
  chatLastLine: [[{ from: 'buyer', name: null, body: 'Still there?', kind: 'text' }, 'buyer'], [{ from: 'team', name: 'Sam', body: 'Yes', kind: 'text' }, 'buyer'],
    [{ from: 'team', name: null, body: 'Yes', kind: 'text' }, 'buyer'], [{ from: 'buyer', name: null, body: 'Hi', kind: 'text' }, 'team'], [{ from: 'team', name: 'Jo', body: 'Hey', kind: 'text' }, 'team'],
    [{ from: 'note', name: null, body: 'team', kind: 'ended' }, 'buyer'], [{ from: 'note', name: null, body: 'x', kind: 'shared' }, 'team'], [{ from: 'note', name: null, body: 'x', kind: 'shared' }, 'buyer'], [null, 'buyer']]
    .map(([last, side]) => ({ last, side, store: 'Westside Trucks', buyer: 'Cal', out: chatLastLine({ last }, side, 'Westside Trucks', 'Cal') })),
  // Buy Now only, with a quantity (buyWords.ts, migration 89): the box's lines, confirming, and a purchase's words
  buyOnly: [[1, 35], [2, 70], [12, 1234.5], [1000, 35000]].map(([q, total]) => ({
    q, total, title: BUY_ONLY.title(q, total), lead: BUY_ONLY.lead('Bosch alternator 12V 90A', q), available: availableLine(q), sold: soldCountLine(q), bought: boughtLine(q),
    what: saleWhat('Bosch alternator 12V 90A', q), boughtSome: PURCHASE.boughtSome('rory_qld', q, total / q, total),
  })),
  // shipping (shipping.ts, migration 90): what a choice comes to, the cell a purchase shows, the address and its line
  shipTotal: [[{ kind: 'ship', cost: 25, per: 'item' }, 3], [{ kind: 'ship', cost: 25, per: 'order' }, 3], [{ kind: 'ship', cost: 8.5, per: null }, 2], [{ kind: 'free', cost: 0 }, 2],
    [{ kind: 'pickup', cost: 0 }, 1], [{ kind: 'later', cost: null }, 3], [null, 1], [{ kind: 'ship', cost: '12.345', per: 'item' }, 2], [{ kind: 'ship', cost: 25, per: 'item' }, 0]]
    .map(([choice, quantity]) => ({ choice, quantity, out: shipTotal(choice, quantity) })),
  shippingCell: [[{ kind: 'ship', cost: 25, per: 'item' }, 75, 3, null], [{ kind: 'ship', cost: 25, per: 'order' }, 25, 3, null], [{ kind: 'ship', cost: 8.5 }, 8.5, 1, null],
    [{ kind: 'free', cost: 0 }, 0, 2, null], [{ kind: 'pickup', cost: 0 }, 0, 1, null], [{ kind: 'later', cost: null }, null, 1, null], [{ kind: 'later' }, 35.5, 1, ' Courier, tracked '],
    [{ kind: 'later' }, 0, 1, null], [{ kind: 'ship', cost: 25, per: 'item' }, null, 2, null], [null, 5, 1, null], [{ kind: 'ship', cost: 1234.5, per: 'item' }, 2469, 2, null]]
    .map(([choice, shipping, quantity, note]) => ({ choice, shipping, quantity, note, out: shippingCell(choice, shipping, quantity, note) })),
  shipTo: [{ name: '  Mel   Ship ', line1: '12 Example St', line2: '', suburb: 'Paddington', state: 'qld', postcode: '4064' },
    { name: 'Mel Ship', line1: '12 Example St', line2: ' Unit 4 ', suburb: 'Paddington', state: 'QLD', postcode: '4064' }, { name: 'M' }, { name: 'Mel', line1: '1' },
    { name: 'Mel', line1: '12 Example St', suburb: '' }, { name: 'Mel', line1: '12 Example St', suburb: 'Paddington', state: 'NZ', postcode: '4064' },
    { name: 'Mel', line1: '12 Example St', suburb: 'Paddington', state: 'qld', postcode: '40640' }, { name: 'Mel', line1: '12 Example St', suburb: 'Paddington', state: 'NT', postcode: '0800' },
    { name: 'x'.repeat(90), line1: 'y'.repeat(130), suburb: 'z'.repeat(70), state: 'WA', postcode: '6000' }, {}]
    .map((a) => ({ address: a, problem: shipToProblem(a), clean: cleanShipTo(a), line: shipToLine(cleanShipTo(a)) })),
  deliverySent: [35, 35.5, 0, 1234.5].map((n) => ({ amount: n, out: DELIVERY_WORDS.sent(n) })),
  // when a bid was made, on a given clock: to the second today, else its day too
  bidWhen: [['2026-12-25T04:04:09Z', 'Australia/Brisbane'], ['2026-12-25T04:59:59Z', 'Australia/Perth'], ['2026-12-24T14:00:00Z', 'Australia/Brisbane'],
    ['2026-12-24T13:59:59Z', 'Australia/Brisbane'], ['2026-12-24T05:00:00Z', 'Australia/Darwin'], ['2026-12-23T13:59:00Z', 'Australia/Brisbane'],
    ['2026-12-08T22:30:45Z', 'Australia/Sydney'], ['2026-01-02T02:05:00Z', 'Australia/Brisbane'], ['2025-12-31T23:00:00Z', 'Australia/Perth'], ['', 'Australia/Brisbane'], ['soon', 'Australia/Brisbane']]
    .map(([iso, zone]) => ({ iso, zone, now: '2026-12-25T05:00:00Z', out: bidWhen(iso, zone, Date.parse('2026-12-25T05:00:00Z')) })),
  // a purchase's state on the buyer's list: [colour, words]
  purchaseTag: [{ status: 'paid' }, { status: 'cancelled' }, { status: 'payment_failed' }, { status: 'deposit_paid', buyer_says_paid_at: '2026-12-18T07:00:00Z' },
    { status: 'deposit_paid', buyer_says_paid_at: null }, { status: 'pending' }].map((p) => ({ ...p, out: purchaseTag(p) })),
  // an asking-price listing (migration 64): its price in a line, and when it went up (the API gives the seller's number ready to show)
  askingLine: [[12500, true], [12500, false], [9, false], [1250000, true]].map(([price, near]) => ({ price, near, out: askingLine(price, near) })),
  // how it shows (priceWays.ts, migration 164): the full price, plus GST with the full price beside it, or on application
  askingView: [
    { price_type: 'asking', asking_price: 49500, near_offer: true }, { price_type: 'plus_gst', asking_price: 49500, near_offer: true }, { price_type: 'plus_gst', asking_price: 49501, near_offer: false },
    { price_type: 'plus_gst', asking_price: 12, near_offer: false }, { price_type: 'plus_gst', asking_price: 9999999, near_offer: false }, { price_type: 'poa', asking_price: null, start_price: 0, near_offer: false },
    { price_type: 'poa', asking_price: null, start_price: 0, near_offer: true }, { price_type: null, asking_price: null, start_price: 0 }, { price_type: null, asking_price: 18500, near_offer: true }, { asking_price: null, start_price: 18500 },
  ].map((l) => ({ l, out: askingView(l), text: askingText(l), near: askingText(l, true), short: askingShort(l) })),
  // its GST, in whole dollars each way, and what a dealer reads as they type
  gst: [1, 7, 10, 45000, 45001, 45455, 124990, 9090909].map((before) => ({ before, out: withGst(before), shows: priceShows(before) }))
    .concat([[45000, 49500], [45454, 50000], [45000, 50000], [45454, 49999]].map(([before, kept]) => ({ before, kept, out: fullPrice(before, kept), shows: priceShows(before, kept) }))),
  gstLine: [['inc', 'asking'], ['inc', null], ['inc', 'plus_gst'], ['inc', 'poa'], ['none', 'plus_gst'], ['private', 'asking'], [null, 'poa']]
    .map(([gst_status, price_type]) => ({ l: { gst_status, price_type }, out: gstLine({ gst_status, price_type }) })),
  beforeGst: [11, 12, 49500, 49999, 50000, 50001, 9999999].map((full) => ({ full, out: beforeGst(full), sale: saleShows(full) })),
  priceTypes: [...MARKET_CATEGORIES, 'utes', ''].flatMap((cat) => [['asking'], ['asking', 'poa'], ['asking', 'plus_gst', 'poa'], null].map((ways) => ({ cat, ways, out: priceTypesFor(cat, ways) }))),
  // Log-in and security's lines (authWords.ts): each second step named, and when it was added and last used (Brisbane's day)
  stepName: [['passkey', 'Chrome on Mac', null, null], ['passkey', 'A passkey', null, null], ['passkey', '', null, null], ['totp', 'Authenticator app', null, null],
    ['sms', null, '•••• ••• 678', 'sms'], ['sms', null, null, 'sms'], ['sms', 'WhatsApp', '•••• ••• 678', 'whatsapp'], ['sms', null, null, 'whatsapp'], ['sms', null, '•••• ••• 678', null]]
    .map(([kind, name, phone, channel]) => ({ kind, name, phone, channel, out: stepName(kind, name, phone, channel) })),
  stepLine: [['2026-12-19T01:00:00Z', null], ['2026-12-19T15:30:00.123456+00:00', '2027-02-03T02:00:00+10:00'], ['2027-01-01T00:00:00Z', '2027-01-01T13:59:59Z']]
    .map(([created, used]) => ({ created, used, out: stepLine(created, used), date: securityDate(created) })),
  // where they're logged in and what's been changed lately (migration 181), and the small sum a device we don't know does first
  changeTitle: [['step_added', 'A passkey'], ['cashout', '344'], ['password', ''], ['email', 'new@example.com'], ['locked', ''], ['something-new', 'Lister']].map(([kind, what]) => ({ kind, what, out: changeTitle(kind, what) })),
  changeLine: [['2027-01-02T06:04:00Z', 'Chrome on Mac', 'QLD'], ['2027-01-01T06:04:00Z', 'the Tyrebiter app on iPhone', null], ['2026-12-22T00:30:00Z', 'a new device', 'overseas'], ['2025-06-01T01:00:00Z', '', null], ['2027-01-02T01:00:00Z', null, 'ACT'], ['2027-01-02T01:00:00Z', 'Firefox on Linux', 'XX']]
    .map(([at, device, place]) => ({ at, device, place, zone: 'Australia/Brisbane', now: '2027-01-02T07:00:00Z', out: changeLine({ at, device, place }, STATE_PLACES, 'Australia/Brisbane', Date.parse('2027-01-02T07:00:00Z')) })),
  sessionName: ['Chrome on Windows', 'the Tyrebiter app on iPhone', 'a new device', '', null].map((device) => ({ device, out: sessionName(device) })),
  sessionLine: [['2026-12-01T01:00:00Z', '2027-01-02T06:04:00Z', 'NT'], ['2026-12-20T01:00:00Z', '2027-01-01T06:04:00Z', 'overseas'], ['2026-12-21T01:00:00Z', '2026-12-31T01:00:00Z', null]]
    .map(([began, seen, place]) => ({ began, seen, place, zone: 'Australia/Brisbane', now: '2027-01-02T07:00:00Z', out: sessionLine({ began, seen, place }, STATE_PLACES, 'Australia/Brisbane', Date.parse('2027-01-02T07:00:00Z')) })),
  puzzles: [['aaaaaaaaaaaaaaaaaaaaaa', 8], ['Zx9_-k3Tq0vWm2Lr7uYp1A', 12], ['0123456789abcdefghijkl', 1]].map(([id, bits]) => {
    const p = { id, bits, until: 0, sig: '' }, n = puzzleTry(p, 0, 1 << 20);
    return { id, bits, n, wrong: [n + 1, n + 2, n + 3].find((x) => !puzzleRight(p, x)) ?? null };
  }),
  // "Seller located in Dandenong, VIC · 40 views" (locatedLine()), the reference site's line above a listing
  locatedLine: [['Dandenong, VIC', 40], ['Perth, WA', 1], ['Hobart, TAS', 0], ['', 7], ['Cairns, QLD', null]].map(([where, views]) => ({ where, views, out: locatedLine(where, views) })),
  // a viewing's day and time in words (enquiryDay(), enquiryTime(); migration 79): "Saturday 2 January", "9:30 am"
  enquiryDay: ['2027-01-02', '2026-12-25', '2028-02-29', '2027-07-04', '2027-02-29', '2027-13-01', 'not a day', '', '2027-1-2'].map((day) => ({ day, out: enquiryDay(day) })),
  enquiryTime: ['00:00', '00:30', '09:30', '11:30', '12:00', '12:30', '17:00', '23:30', '24:00', '12:60', '9:30', ''].map((time) => ({ time, out: enquiryTime(time) })),
  // a business's listing (migration 85): "More from Westside Trucks", "See all 8 listings ›", and its hours today on its own
  // clock ("Open today 8:30 am to 5:30 pm (Brisbane time)", "Closed today", or nothing without hours)
  moreFromLine: ['Westside Trucks', 'A & B Motors'].map((store) => ({ store, out: moreFromLine(store) })),
  // a business's offer on the listing, for a member who got it (migration 84): its price and how much off the asking price
  // it is now (the asking price can have come down since), or what's included; when it ends on the listing's clock; and
  // what "Ask about this offer" fills the email with
  // a seller's Fixed Price Offer (migration 131): the member's lines (what it is, until when on the listing's clock, how it
  // works, where it's up to), the watchlist's line, and the seller's (who it went to, how it's going)
  fixedOfferLines: [
    { price: 180, left: 1, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'open', mine: 'sent', state: 'QLD', seller: 'Fern131' },
    { price: 35, left: 3, quantity: 3, buy_only: true, ends_at: '2026-12-31T01:05:00Z', status: 'open', mine: 'sent', state: 'WA', seller: null },
    { price: 35, left: 1, quantity: 1, buy_only: true, ends_at: '2027-01-01T13:30:00Z', status: 'open', mine: 'sent', state: 'NSW', seller: 'Bea' },
    { price: 52990, left: 1, quantity: 1, buy_only: false, ends_at: '2027-01-02T00:00:00Z', status: 'open', mine: 'declined', state: 'VIC', seller: 'A & B {Motors}' },
    { price: 180, left: 0, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'sold', mine: 'accepted', state: 'QLD', seller: 'Fern131' },
    { price: 180, left: 0, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'sold', mine: 'sent', state: 'TAS', seller: 'Fern131' },
    { price: 180, left: 0, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'sold', mine: 'declined', state: 'SA', seller: 'Fern131' },
    { price: 180, left: 1, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'withdrawn', mine: 'sent', state: 'NT', seller: '' },
    { price: 180, left: 1, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'ended', mine: 'declined', state: 'ACT', seller: 'Fern131' },
    { price: 1, left: 1000, quantity: 1000, buy_only: true, ends_at: '2027-03-01T23:59:00Z', status: 'ended', mine: 'sent', state: null, seller: 'Fern131' },
  ].map((o) => ({ o, out: fixedOfferLines(o), watch: fixedOfferWatchLine(o) })),
  // making an offer on a listing that takes them (migration 150): whether one does, from what anyone sees of it; what an
  // offer can be, and what's wrong with one or a counter-offer; the member's lines, the watchlist's, the seller's, an
  // earlier offer's, and what's waiting on the seller, the soonest to run out first
  takesOffers: (() => {
    const L = (o = {}) => ({ status: 'live', method: 'auction', takes_offers: true, seller_type: 'private', starts_at: '2026-12-10T00:00:00Z', ends_at: '2026-12-31T09:00:00Z',
      has_reserve: true, reserve_met: false, buy_now_price: null, asking_price: null, current_bid: 0, bid_count: 0, quantity: 1, quantity_sold: 0, ...o });
    const now = '2026-12-27T00:00:00Z';
    return [L(), L({ takes_offers: false }), L({ takes_offers: null }), L({ seller_type: 'business' }), L({ status: 'sold' }), L({ status: 'scheduled' }), L({ ends_at: '2026-12-27T00:00:00Z' }),
      L({ ends_at: null }), L({ starts_at: '2026-12-28T00:00:00Z' }), L({ starts_at: null }), L({ reserve_met: true }), L({ has_reserve: false, reserve_met: true, current_bid: 150, bid_count: 3 }),
      L({ buy_now_price: 400 }), L({ buy_now_price: 400, current_bid: 150, bid_count: 2 }), L({ buy_now_price: 400, current_bid: 399, bid_count: 2 }), L({ buy_now_price: 400, current_bid: 400, bid_count: 9 }),
      L({ method: 'classified', asking_price: 18500 }), L({ method: 'classified', asking_price: 1 }), L({ method: 'classified', asking_price: null }),
      L({ method: 'buynow', buy_now_price: 35, quantity: 5, quantity_sold: 2 }), L({ method: 'buynow', buy_now_price: 35, quantity: 5, quantity_sold: 5 }), L({ method: 'buynow', buy_now_price: 1 })]
      .map((lot) => ({ lot, now, out: takesOffers(lot, Date.parse(now)), range: offerRange(lot) }));
  })(),
  offerHint: [[1, null], [1, 249], [151, null], [151, 399], [1, 1]].map(([min, max]) => ({ min, max, out: offerHint(min, max) })),
  offerMoney: [[250, 1], [30, 2], [1250, 10], [18500, 1]].map(([amount, quantity]) => ({ amount, quantity, out: offerMoney(amount, quantity) })),
  offerProblem: [['250', 1, null], ['$1,250', 1, 1249], ['1250', 1, 1250], ['', 1, null], ['  ', 1, null], ['25.5', 1, null], ['25.00', 1, null], ['abc', 1, null], ['0', 1, null], ['-5', 1, null],
    ['150', 151, 399], ['151', 151, 399], ['400', 151, 399], ['10000000', 1, null], ['10000001', 1, null], [' 3 000 ', 1, null], ['1e3', 1, null]]
    .map(([text, min, max]) => ({ text, min, max, out: offerProblem(text, min, max) })),
  counterProblem: [['300', 250, 399], ['250', 250, 399], ['249', 250, null], ['400', 250, 399], ['$399', 250, 399], ['', 250, 399], ['300.5', 250, 399], ['5000', 250, null]]
    .map(([text, amount, max]) => ({ text, amount, max, out: counterProblem(text, amount, max), hint: counterHint(amount, max) })),
  myOfferLines: (() => {
    const O = (o = {}) => ({ id: 7, n: 1, amount: 250, quantity: 1, delivery: { kind: 'pickup' }, shipping: null, sent_at: '2026-12-27T05:42:00Z', ends_at: '2026-12-28T05:42:00Z', status: 'open',
      why: null, counter: null, counter_ends_at: null, decided_at: null, ...o });
    const M = (offer, o = {}) => ({ can: false, problem: null, min: 1, max: 399, stock: 1, used: 1, left: 6, offer: offer && O(offer), ...o });
    const C = { counter: 325, counter_ends_at: '2026-12-29T01:15:00Z' };
    return [
      [M(null, { can: true, used: 0, left: 7 }), 'QLD'], [M({}), 'QLD'], [M({}), 'WA'], [M({ amount: 30, quantity: 2 }), null], [M({ status: 'countered', ...C }), 'NSW'],
      [M({ status: 'countered', ...C }, { can: true }), 'NSW'], [M({ status: 'accepted' }), 'VIC'], [M({ status: 'accepted', ...C }), 'VIC'], [M({ status: 'accepted' }, { left: 0, used: 7 }), 'VIC'],
      [M({ status: 'declined' }, { can: true }), 'SA'], [M({ status: 'declined', ...C }, { can: true, left: 1, used: 6 }), 'SA'], [M({ status: 'declined' }, { left: 0, used: 7 }), 'SA'],
      [M({ status: 'declined' }, { problem: 'the listing has closed' }), 'SA'], [M({ status: 'withdrawn' }, { can: true }), 'TAS'], [M({ status: 'withdrawn', ...C }, { can: true }), 'TAS'],
      [M({ status: 'ended' }, { can: true }), 'NT'], [M({ status: 'ended', ...C }, { can: true }), 'NT'],
      ...[...Object.keys(OFFER_CLOSED), 'mystery', null].map((why) => [M({ status: 'closed', why }, { can: ['price', 'quantity', 'changed', 'bid'].includes(why) }), 'ACT']),
      [M({ status: 'closed', why: 'sold', ...C, amount: 30, quantity: 3 }), 'QLD'],
    ].map(([m, state]) => ({ m, state, out: myOfferLines(m, state), watch: offerWatchLine(m.offer, state) }));
  })(),
  offerDeliveryLine: [[null, null], [{ kind: 'pickup', label: 'Pick-up from Ipswich, QLD' }, null], [{ kind: 'free', label: 'Free shipping Australia-wide' }, 0], [{ kind: 'ship', label: 'Courier Australia-wide' }, 18],
    [{ kind: 'ship', label: 'Local' }, 0], [{ kind: 'ship', label: 'Courier' }, 149.5], [{ kind: 'combine' }, 2], [{ kind: 'combine' }, 0], [{ kind: 'later' }, null]]
    .map(([d, shipping]) => ({ d, shipping, out: offerDeliveryLine(d, shipping) })),
  sellerOfferLines: (() => {
    const O = (o = {}) => ({ id: 9, n: 1, amount: 250, quantity: 1, delivery: { kind: 'pickup' }, shipping: null, sent_at: '2026-12-27T05:42:00Z', ends_at: '2026-12-28T05:42:00Z', status: 'open',
      why: null, counter: null, counter_ends_at: null, decided_at: null, from: 'Ava150', feedback: { positive: 12, neutral: 0, negative: 0, total: 12, percent: 100 }, ...o });
    const C = { counter: 325, counter_ends_at: '2026-12-29T01:15:00Z' };
    const waiting = (o) => o.status === 'open' || o.status === 'countered';
    return [O(), O({ from: null, feedback: null }), O({ amount: 30, quantity: 2, delivery: { kind: 'ship', label: 'Courier' }, shipping: 18 }), O({ status: 'countered', ...C }),
      O({ status: 'accepted' }), O({ status: 'accepted', ...C }), O({ status: 'declined' }), O({ status: 'declined', ...C }), O({ status: 'withdrawn' }), O({ status: 'withdrawn', ...C }),
      O({ status: 'ended' }), O({ status: 'ended', ...C }), ...[...Object.keys(OFFER_CLOSED), 'mystery', null].map((why) => O({ status: 'closed', why }))]
      .flatMap((o) => ['QLD', 'WA'].slice(0, waiting(o) ? 2 : 1).map((state) => ({ o, state, out: sellerOfferLines(o, state), earlier: waiting(o) ? null : earlierOfferLine(o) })));
  })(),
  offersNow: [[true, null], [false, null], [false, 'it isn\'t listed now'], [true, 'bidding has met the reserve, so it isn\'t taking offers any more'], [true, 'they\'ve all sold']]
    .map(([on, problem]) => ({ on, problem, out: offersNowLine({ on, problem }) })),
  acceptAsk: [[250, 1, 1], [30, 2, 5], [30, 5, 5], [30, 1, 5]].map(([amount, quantity, left]) => ({ amount, quantity, left, out: acceptAskLine({ amount, quantity }, left) })),
  // a vehicle's background check (migration 157): what buyers read, line by line, why there's none, what's under it, and its
  // seller's own lines and whether they can ask again
  // Value my car (migration 161): what an address asks for and the ones it goes on to, each kind's makes and a make's models,
  // what's said of an answer, a number plate's, and where the middle price sits between the other two
  valueAsk: VALUE_ASKS.map((q) => { const a = askFrom((k) => q[k], 2026); return { q, ask: a, params: askParams(a), start: startParams(a), what: valueWhat(a) }; }),
  valueStart: [{ title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018', km: '84,000' }, { title: `  A   ute ${'x'.repeat(90)}`, year: '18', km: '9999999' }, { make: 'Jayco' }, { km: '84000' }, {}].map((q) => ({ q, form: startForm((k) => q[k]) })),
  valueMakes: VALUE_CATEGORIES.map((cat) => ({ cat, out: valueMakes(cat) })),
  valueModels: [['Toyota', 'cars'], ['Ford', 'cars'], ['Honda', 'cars'], ['Honda', 'motorbikes'], ['Isuzu', 'trucks'], ['Isuzu', 'cars'], ['Jayco', 'caravans'], ['Nobody', 'cars'], ['', 'boats']].map(([make, cat]) => ({ make, cat, out: valueModels(make, cat) })),
  valueView: VALUE_ANSWERS.flatMap((v) => VALUE_ASKS.slice(0, 4).map((q) => { const ask = askFrom((k) => q[k], 2026); return { v, ask, now: 2026, view: valueView(v, ask, 2026) }; })),
  plateView: PLATE_ANSWERS.map((v) => ({ v, view: plateView(v) })),
  valueMark: [[38000, 42000, 46000], [9000, 9000, 9000], [100, 101, 900], [100, 899, 900], [8600, 9100, 12000]].map(([low, mid, high]) => ({ low, mid, high, out: valueMark({ low, mid, high }) })),
  plateTopUp: [10, 12.5].map((min) => ({ min, out: plateTopUp(min) })),
  // couriers (src/lib/courier.ts, migration 162): what's typed as a parcel, what's wrong with it, and how it reads; an estimate's
  // options put with a listing's own; when it's picked up; and a price against what the buyer paid for shipping
  parcelFrom: [{ kind: 'box', length: '40', width: '30', height: '20', weight: '5', count: '1' }, { kind: 'box', length: ' 65 ', width: '65', height: '25', weight: '22.5', count: ' 4' }, { kind: 'bag', length: '45', width: '30', height: '10', weight: '.5', count: '' },
    { kind: 'bag', length: '46', width: '30', height: '10', weight: '1', count: '1' }, { kind: 'bag', length: '45', width: '45', height: '10', weight: '1', count: '1' }, { kind: 'bag', length: '45', width: '30', height: '10', weight: '5.1', count: '1' },
    { kind: 'box', length: '', width: '', height: '', weight: '', count: '1' }, { kind: 'box', length: '30.5', width: '20', height: '20', weight: '5', count: '1' }, { kind: 'box', length: '0', width: '20', height: '20', weight: '5', count: '1' },
    { kind: 'box', length: '151', width: '20', height: '20', weight: '5', count: '1' }, { kind: 'box', length: '64', width: '63', height: '63', weight: '5', count: '1' }, { kind: 'box', length: '63', width: '63', height: '62', weight: '25', count: '10' },
    { kind: 'box', length: '40', width: '30', height: '20', weight: '', count: '1' }, { kind: 'box', length: '40', width: '30', height: '20', weight: '5 kg', count: '1' }, { kind: 'box', length: '40', width: '30', height: '20', weight: '0', count: '1' },
    { kind: 'box', length: '40', width: '30', height: '20', weight: '2.25', count: '1' }, { kind: 'box', length: '40', width: '30', height: '20', weight: '25.1', count: '1' }, { kind: 'box', length: '40', width: '30', height: '20', weight: '5', count: '11' },
    { kind: 'box', length: '40', width: '30', height: '20', weight: '5', count: 'two' }, { kind: 'box', length: '1e2', width: '-3', height: '20cm', weight: '1,5', count: '0' }].map((d) => {
    const p = parcelFrom(d), problem = parcelProblem(p);
    return { draft: d, parcel: p, problem, started: parcelStarted(d), line: problem ? null : parcelLine(p), back: problem ? null : parcelDraft(p) };
  }),
  withEstimate: [[[], 1], [[{ label: 'Courier Australia-wide', cost: 25 }], 1], [[{ label: 'Brisbane metro', cost: 8.5 }, { label: '  ', cost: 0 }, { label: 'courier to Queensland', cost: 14, to: 'QLD' }], 8], [[{ label: 'Couriers I know', cost: 9 }, { label: 'Post', cost: 12, to: 'AU' }], 8],
    [[{ label: 'A', cost: 1 }, { label: 'B', cost: 2 }, { label: 'C', cost: 3 }], 8]].map(([own, n]) => {
    const add = COURIER_PLACES.slice(0, n).map((p, i) => ({ label: n === 1 ? ESTIMATE_WORDS.toWide : ESTIMATE_WORDS.toState.replace('{place}', estimatePlace(p.state)), cost: 12.5 + i, to: n === 1 ? 'AU' : p.state, time: '2-5' }));
    return { own, add, out: withEstimate(own, add) };
  }),
  courierPickup: [['2027-01-05', '09:00', '17:00'], ['2027-01-05', '12:30', '17:15'], ['2027-12-25', null, null], ['2027-02-30', '09:00', '17:00'], [null, '9:00', '17:00']].map(([day, from, to]) => ({ day, from, to, out: courierPickup(day, from, to) })),
  // under the day, and what's ticked: a buyer's courier picks it up from the seller, who packs it
  courierUnder: ['seller', 'buyer', 'other'].flatMap((role) => [true, false].flatMap((print) => [[1, 2], null].map((days) => courierOption({ key: 'road', carrier: 'Sample Road', service: 'Road', price: 12.74, days, signed: !days, print, pickup: ['2027-01-05'], from: '09:00', to: '17:00' })))
    .map((option) => ({ role, option, out: courierUnder(role, option) }))),
  courierReady: ['seller', 'buyer', 'other'].flatMap((role) => ['between 9am and 5pm', null].map((when) => ({ role, when, out: courierDayLine(role, when), agree: courierAgree(role) }))),
  // a booking before it's paid for, what to do once it's booked, its facts, and what they told us and what our team said
  courierProblem: (() => {
    const end = (o) => ({ name: 'Sam Lee', company: null, line1: '4 Hill St', line2: null, suburb: 'Dubbo', state: 'NSW', postcode: '2830', phone: '0491 570 156', ...o });
    const ok = { option: 'swift', day: '2027-01-05', contents: 'Brake calipers', note: null, from: end(), to: end({ name: 'Bo Carter', line1: '7 Example St', phone: '+61 491 570 157' }), agree: true };
    return [ok, { ...ok, option: null }, { ...ok, day: '' }, { ...ok, contents: ' ab ' }, { ...ok, contents: 'x'.repeat(81) }, { ...ok, note: 'x'.repeat(101) }, { ...ok, agree: false }, { ...ok, from: null },
      { ...ok, from: end({ name: 'S' }) }, { ...ok, from: end({ line1: 'Hill' }) }, { ...ok, to: end({ line1: null }) }, { ...ok, to: end({ line1: 'PO Box 12' }) }, { ...ok, from: end({ line2: 'Parcel locker 100' }) }, { ...ok, to: end({ line1: '12 Boxer St' }) },
      { ...ok, to: end({ phone: '12345' }) }, { ...ok, from: end({ phone: null }) }, { ...ok, from: end({ phone: '(02) 6882 1234' }) }].map((b) => ({ booking: b, out: courierProblem(b) }));
  })(),
  courierTodo: (() => {
    const b = { status: 'booked', mine: true, role: 'seller', print: true, number: 'SW123456', ref: 'CB-00012', day: '2027-01-05', day_from: '09:00', day_to: '17:00', cancelling: false, missed: false };
    return [b, { ...b, print: false }, { ...b, print: false, number: null }, { ...b, role: 'buyer' }, { ...b, role: 'buyer', mine: false }, { ...b, mine: false }, { ...b, role: 'other', day_from: null, day_to: null }, { ...b, cancelling: true }, { ...b, status: 'collected' },
      { ...b, status: 'waiting' }, { ...b, missed: true }, { ...b, missed: true, role: 'buyer' }, { ...b, missed: true, role: 'buyer', mine: false }].map((x) => ({ booking: x, out: courierTodo(x) }));
  })(),
  courierFacts: (() => {
    const p = { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 };
    const b = { day: '2027-01-05', day_from: '09:00', day_to: '17:00', contents: 'Brake calipers', parcel: p, signed: false, note: 'By the roller door', price: 13.5, extra: 4.2,
      from: { name: 'Sam Lee', company: 'Lee Motors', line1: '4 Hill St', line2: 'Unit 2', suburb: 'Dubbo', state: 'NSW', postcode: '2830' }, to: { name: 'Bo Carter', company: 'Bo Carter', line1: '7 Example St', line2: null, suburb: 'Paddington', state: 'QLD', postcode: '4064' } };
    return [b, { ...b, signed: true, note: null, extra: 0, parcel: { ...p, count: 4, weight: 22.5 } }, { day: '2027-01-05', day_from: null, day_to: null, contents: 'Wheel nuts', parcel: { ...p, kind: 'bag' }, signed: true }].map((x) => ({ booking: x, out: courierFacts(x) }));
  })(),
  courierSaleLine: (() => {
    const b = { status: 'booked', line: 'Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.', mine: false, role: 'buyer', print: true, number: 'SW123456', ref: 'CB-00012', day: '2027-01-05', day_from: '09:00', day_to: '17:00', missed: false };
    return [[b, true], [b, false], [{ ...b, print: false }, true], [{ ...b, print: false, number: null }, true], [{ ...b, missed: true }, true], [{ ...b, mine: true, role: 'seller' }, true], [{ ...b, status: 'collected' }, true]]
      .map(([x, seller]) => ({ booking: x, seller, out: courierSaleLine(x, seller) }));
  })(),
  courierAsked: ["The courier didn't come: I waited in all day.", 'It arrived damaged', 'Is it lost?', ' Something else: hm... '].map((what) => ({ what, asked: courierAsked(what), answer: courierAnswer(what) })),
  courierOver: [[11.8, 14], [14, 14], [20.24, 14], [31.1, 14.5], [12, 0], [12, null], [15.5, 14]].map(([price, paid]) => ({ price, paid, out: courierOver(price, paid) })),
  // (and a car's ratings: migration 158)
  carRatings: RATING_DOCS.map((r) => ({ r, view: ratingsView(r) })),
  safetyCell: [[null, null], [3, 3], [2, 4], [5, 5], [4, null]].map(([safety, safety_top]) => ({ safety, safety_top, out: safetyCell({ safety, safety_top }) })),
  background: BG_DOCS.map((b) => ({ b, rows: backgroundRows(b), why: backgroundWhyNot(b), foot: backgroundFoot(b), footSale: backgroundFoot(b, true), brief: backgroundBrief(b), look: backgroundLook(b) })),
  sellerBackground: BG_SELLER.map((b) => ({ b, lines: sellerBackgroundLines(b), check: sellerCheck(b), act: sellerBackgroundAct(b) })),
  // what's said about its check beside an offer, and in the plan picker (migration 159)
  offerCheck: BG_DOCS.flatMap((b) => ['buyer', 'accept', 'seller'].map((who) => ({ b, who, out: offerCheckLine(b, who) }))),
  planCheck: [[null, 6.6], [{ owing: true, pays: true, at: null }, 6.6], [{ owing: false, pays: true, at: '2026-12-20T03:00:00Z' }, null], [{ owing: true, pays: false, at: '2026-12-20T03:00:00Z' }, 6.6], [{ owing: true, pays: false, at: null }, 6.6],
    [{ owing: true, pays: false, at: null }, null], [{ owing: true, pays: null, at: null }, 6.6]].map(([p, price]) => ({ p, price, out: planCheckLine(p, price) })),
  // paying for something on its own (migration 159): what can pay, and what's chosen
  serviceWays: [{ balance: 20, ready: true }, { balance: 5, ready: true }, { balance: -12, autopay: { on: true, room: 500 }, ready: true }, { balance: 0, autopay: { on: false, room: 500 }, ready: false },
    { balance: 100, account: { hold: false, room: 40 }, ready: true }, { balance: 100, account: { hold: true, room: 400 }, ready: true }, { balance: 0, account: { hold: false, room: 5 }, ready: true }, { balance: 0, account: { hold: false, room: null }, ready: false }]
    .flatMap((w) => [6.6, 24.95].flatMap((due) => [null, 'account', 'balance', 'card'].map((picked) => ({ w, due, picked, way: serviceWay(w, due, picked), can: Object.fromEntries(['account', 'balance', 'card'].map((k) => [k, serviceCan(w, due, k)])), go: serviceGo(due, serviceWay(w, due, picked)) })))),
  // before you buy (migration 160): who can look at it, where they work and what they cost; workshops near a place
  partnersFor: BOOKING_PARTNERS.length ? [[null, null], ['QLD', 'cars'], ['NSW', 'caravans'], ['TAS', 'boats'], [null, 'trucks'], ['vic', null]].flatMap(([state, category]) => ['inspection', 'mechanic'].map((kind) => ({ kind, state, category, out: partnersFor(BOOKING_PARTNERS, kind, state, category).map((p) => p.slug) }))) : [],
  bookingPartners: BOOKING_PARTNERS.map((p) => ({ p, places: partnerPlaces(p), from: partnerFrom(p), facts: inspectorFacts(p) })),
  nearState: ['Toowoomba, QLD 4350', 'Mount Isa, QLD 4825', 'Barton, ACT 2600', '4350', '', 'Toowoomba', 'Toowoomba QLD 4350', null].map((near) => ({ near, out: nearState(near) })),
  reportGo: [24.95, 30, 19.5].map((price) => ({ price, out: reportGo(price) })),
  workshopAway: [0, 0.4, 1, 1.5, 12.49, 88].map((km) => ({ km, out: workshopAway(km) })),
  workshopsFound: [[0, 50, 'Toowoomba, QLD 4350'], [1, 50, 'Toowoomba, QLD 4350'], [12, 250, '4350']].map(([n, km, place]) => ({ n, km, place, out: workshopsFound(n, km, place) })),
  registrationLine: [['registered', 'QLD', '2027-03-14'], ['registered', 'NSW', null], ['registered', null, '2027-11-01'], ['registered', null, null], ['unregistered', null, null], ['', null, null], [null, null, null]]
    .map(([registration, rego_state, rego_expiry]) => ({ registration, rego_state, rego_expiry, out: registrationLine({ registration, rego_state, rego_expiry }) })),
  recordDay: ['2026-12-28', '2027-03-04', '2026-12-28T13:59:59Z', '2026-12-28T14:00:00Z', '2026-13-01', '', null, 'soon'].map((when) => ({ when, out: recordDay(when) })),
  offersToAnswer: [[
    { id: 1, title: 'Alternator', state: 'QLD', price_offers: { on: true, can: true, max: 199, open: [
      { id: 4, n: 1, amount: 150, quantity: 1, sent_at: '2026-12-27T05:42:00Z', ends_at: '2026-12-28T05:42:00Z', status: 'open', from: 'Ava150' },
      { id: 3, n: 1, amount: 120, quantity: 1, sent_at: '2026-12-27T02:00:00Z', ends_at: '2026-12-28T02:00:00Z', status: 'countered', counter: 160, counter_ends_at: '2026-12-28T04:00:00Z', from: 'Cam150' }], earlier: [] } },
    { id: 2, title: 'Spotlights', state: 'WA', price_offers: { on: true, can: true, max: null, open: [
      { id: 6, n: 1, amount: 60, quantity: 1, sent_at: '2026-12-27T01:42:00Z', ends_at: '2026-12-28T01:42:00Z', status: 'open', from: 'Cam150' },
      { id: 5, n: 2, amount: 70, quantity: 1, sent_at: '2026-12-27T01:42:00Z', ends_at: '2026-12-28T01:42:00Z', status: 'open', from: 'Ava150' }], earlier: [] } },
    { id: 3, title: 'Horn', price_offers: null }, { id: 4, title: 'Wheel nuts' },
  ], []].map((rows) => ({ rows, out: offersToAnswer(rows).map((x) => ({ lot: x.lot, title: x.title, line: x.line, offer: x.offer.id })) })),
  // whether a listing's sale is the two's to arrange, with no account to pay into (saleArranged(), migration 150)
  saleArranged: [[null, ['bank']], ['classified', ['bank']], ['classified', null], [null, ['cash']], [null, ['payid', 'cash']], ['buynow', ['other']], ['auction', null], ['buynow', []]]
    .map(([method, pay_methods]) => ({ method, pay_methods, out: saleArranged({ method, pay_methods }) })),
  fixedOfferSentLines: [
    [{ price: 180, quantity: 1, sold: 0, sent_to: 2, ends_at: '2026-12-28T05:42:00Z', status: 'open', accepted: 0, declined: 0 }, 'QLD', false],
    [{ price: 180, quantity: 1, sold: 0, sent_to: 1, ends_at: '2026-12-28T05:42:00Z', status: 'open', accepted: 0, declined: 1 }, 'WA', false],
    [{ price: 180, quantity: 1, sold: 1, sent_to: 3, ends_at: '2026-12-28T05:42:00Z', status: 'sold', accepted: 1, declined: 1 }, 'NSW', false],
    [{ price: 35, quantity: 3, sold: 2, sent_to: 2, ends_at: '2026-12-31T01:05:00Z', status: 'open', accepted: 1, declined: 0 }, 'WA', true],
    [{ price: 35, quantity: 3, sold: 3, sent_to: 4, ends_at: '2026-12-31T01:05:00Z', status: 'sold', accepted: 2, declined: 2 }, 'VIC', true],
    [{ price: 35, quantity: 1, sold: 1, sent_to: 1, ends_at: '2026-12-31T01:05:00Z', status: 'sold', accepted: 1, declined: 0 }, 'SA', true],
    [{ price: 35, quantity: 3, sold: 0, sent_to: 1, ends_at: '2026-12-31T01:05:00Z', status: 'withdrawn', accepted: 0, declined: 0 }, 'TAS', true],
    [{ price: 1250, quantity: 1, sold: 0, sent_to: 12, ends_at: '2027-01-11T01:00:00Z', status: 'ended', accepted: 0, declined: 3 }, 'NT', false],
    [{ price: 1250, quantity: 5, sold: 1, sent_to: 12, ends_at: '2027-01-11T01:00:00Z', status: 'ended', accepted: 1, declined: 0 }, null, true],
  ].map(([o, state, buyOnly]) => ({ o: { id: 1, days: 3, sent_at: '2026-12-25T05:42:00Z', ...o }, state, buyOnly, out: fixedOfferSentLines({ id: 1, days: 3, sent_at: '2026-12-25T05:42:00Z', ...o }, state, buyOnly) })),
  // saved cards (migration 132): a card's name, its expiry as printed, the day it stops working, its state on a day, and
  // its line under its name
  cards: [
    ['visa', '4242', 12, 2027, '2026-12-24', 'credit'], ['mastercard', '4444', 1, 2027, '2026-12-24', 'debit'], ['amex', '0005', 2, 2031, '2031-01-29', 'credit'],
    ['amex', '0005', 2, 2031, '2031-01-30', 'prepaid'], ['eftpos_au', '1234', 2, 2031, '2031-02-28', null], ['diners', '0004', 2, 2031, '2031-03-01', 'unknown'],
    ['unionpay', '0005', 12, 2030, '2030-12-31', 'credit'], ['Visa', '1881', 6, 2026, '2026-12-24', 'debit'], ['nonsense', '9999', 11, 2040, '2026-12-24', 'credit'],
    [null, '0000', 1, 2027, '2026-12-02T23:00:00Z', 'debit'],
  ].map(([brand, last4, month, year, today, funding]) => {
    const state = cardState(month, year, today);
    return { brand, last4, month, year, today, funding, name: cardName(brand, last4), expiry: cardExpiry(month, year), ends: cardEnds(month, year), state,
      line: cardLine({ exp_month: month, exp_year: year, state }), fundingLabel: cardFunding(funding) };
  }),
  // AutoPay (migration 133): the next charge day after a day, a day in the emails' words, and the balance's lines for a
  // member's AutoPay (on with a charge coming, on and owing, on and owing nothing, off)
  autopayDays: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-03', '2027-02-28', '2028-02-28', '2028-02-29', '2026-12-31T23:59:00+10:00', 'not a day']
    .map((today) => ({ today, next: nextChargeDay(today), day: chargeDay(today) })),
  autopay: [
    { on: true, card: { name: 'Visa ending 4242' }, balance: -49, owe: 49, next_on: '2027-01-07', charge: { status: 'told', due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, charged: null } },
    { on: true, card: { name: 'Mastercard ending 4444' }, balance: -8, owe: 8, next_on: '2027-01-14', charge: { status: 'charging', due_on: '2027-01-14', owed: 20, fee: 1, total: 21, charged: 9 } },
    { on: true, card: { name: 'Visa ending 4242' }, balance: -20, owe: 20, next_on: '2027-01-14', charge: null },
    { on: true, card: { name: 'Visa ending 4242' }, balance: 12.5, owe: 0, next_on: '2027-01-14', charge: null },
    { on: true, card: null, balance: -3, owe: 3, next_on: null, charge: null },
    { on: false, card: null, balance: -8, owe: 8, next_on: null, charge: null },
    { on: false, card: null, balance: 0, owe: 0, next_on: null, charge: null },
  ].map((a) => ({ a, balance: autopayBalanceLine(a), owes: autopayOwesLine(a) })),
  watchOfferLines: [
    { kind: 'discount', price: 30500, was: 32500, asking: 32500, extra: null, last_day: '2026-12-24', state: 'QLD' },
    { kind: 'discount', price: 30500, was: 32500, asking: 31000, extra: null, last_day: '2026-12-31', state: 'NSW' },
    { kind: 'discount', price: 31000, was: 32500, asking: 31000, extra: null, last_day: '2027-01-02', state: 'WA' },
    { kind: 'discount', price: 52990.5, was: 54990, asking: 54990, extra: null, last_day: '2027-01-02', state: 'vic' },
    { kind: 'discount', price: 1, was: 1250000, asking: 1250000, extra: null, last_day: '2028-02-29', state: 'NT' },
    { kind: 'extra', price: null, was: 32500, asking: 32500, extra: 'Free tow bar and a full tank', last_day: '2026-12-24', state: 'SA' },
    { kind: 'extra', price: null, was: 32500, asking: 30000, extra: 'A & B detail, "{store}" inside', last_day: '2026-12-24', state: 'TAS' },
    { kind: 'extra', price: null, was: 32500, asking: 32500, extra: null, last_day: '2026-12-24', state: 'ACT' },
    { kind: 'discount', price: null, was: 32500, asking: 32500, extra: null, last_day: '2026-12-24', state: null },
    { kind: 'discount', price: 30500, was: 32500, asking: 32500, extra: null, last_day: '2027-02-29', state: 'XX' },
    { kind: 'discount', price: 30500, was: 32500, asking: 32500, extra: null, last_day: 'not a day', state: '' },
    // on one with its price on application (migration 164)
    { kind: 'extra', price: null, was: null, asking: null, extra: 'A free first service', last_day: '2026-12-24', state: 'QLD' },
  ].map((o, i) => ({ ...o, id: i + 1, store: i === 6 ? 'A & B {Motors}' : 'Westside Trucks', slug: 'westside-trucks', ends_at: '2026-12-24T14:00:00Z' }))
    .map((o) => ({ o, out: watchOfferLines(o) })),
  seeAllLine: [8, 1, 0, 2.5, -3, null].map((n) => ({ n, out: seeAllLine(n) })),
  todayLine: [
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'QLD', '2026-12-21T01:00:00Z'],
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'QLD', '2026-12-20T13:59:00Z'],
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'QLD', '2026-12-20T14:00:00Z'],
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'WA', '2026-12-20T15:30:00Z'],
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'VIC', '2026-12-19T23:00:00Z'],
    [{ mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null }, 'NSW', '2026-12-19T12:30:00Z'],
    [{ fri: ['00:00', '23:30'] }, 'SA', '2027-01-01T00:00:00Z'],
    [{ fri: ['00:00', '23:30'] }, null, '2027-01-01T00:00:00Z'],
    [{}, 'QLD', '2026-12-21T01:00:00Z'], [null, 'QLD', '2026-12-21T01:00:00Z'], [{ mon: null }, 'QLD', '2026-12-21T01:00:00Z'],
  ].map(([hours, state, now]) => ({ hours, state, now, out: todayLine(hours, state, new Date(now)) })),
  // "18 others watchlisted" (watchedLine()): everyone watching but the member looking
  watchedLine: [[18, false], [19, true], [1, false], [2, true], [1, true], [0, false], [null, false]].map(([watchers, mine]) => ({ watchers, mine, out: watchedLine(watchers, mine) })),
  listedAgo: ['2026-12-18T01:00:00Z', '2026-12-17T13:59:00Z', '2026-12-17T14:01:00Z', '2026-12-16T05:00:00Z', '2026-11-18T05:00:00Z', '2026-11-17T05:00:00Z',
    '2026-10-01T00:00:00Z', '2026-12-19T00:00:00Z', null, 'not a date'].map((iso) => ({ iso, now: '2026-12-18T05:00:00Z', out: listedAgo(iso, Date.parse('2026-12-18T05:00:00Z')) })),
  // a store's sale price on an asking-price listing (migration 67): was, how much off (from 5%, rounded down) and its end
  saleLines: [
    { method: 'classified', asking_price: 9000, was_price: 10000, sale_ends_at: '2027-01-02T09:00:00Z' },
    { method: 'classified', asking_price: '9500', was_price: '9999', sale_ends_at: '2026-12-31T13:59:00Z' },
    { method: 'classified', asking_price: 9500, was_price: 10000, sale_ends_at: '2026-12-31T14:00:00Z' },
    { method: 'classified', asking_price: 1, was_price: 1250000, sale_ends_at: '2027-01-15T00:00:00Z' },
    { method: 'classified', asking_price: 9000, was_price: 10000, sale_ends_at: '2026-12-18T05:00:00Z' },
    { method: 'classified', asking_price: 9000, was_price: 9000, sale_ends_at: '2027-01-02T09:00:00Z' },
    { method: 'classified', asking_price: 9000, was_price: null, sale_ends_at: null },
    { method: 'auction', asking_price: null, was_price: 10000, sale_ends_at: '2027-01-02T09:00:00Z' },
    { method: 'classified', asking_price: 9000, was_price: 10000, sale_ends_at: 'not a date' },
    // plus GST (migration 164): which of its two prices that was
    { method: 'classified', price_type: 'plus_gst', asking_price: 49500, was_price: 55000, sale_ends_at: '2027-01-02T09:00:00Z' },
  ].map((lot) => ({ lot, now: '2026-12-18T05:00:00Z', out: saleLines(lot, Date.parse('2026-12-18T05:00:00Z')) })),
  // white or dark words on a store's own colour
  // help writing a listing (register section 92): what each category's seller can pick (describeTagsFor()), and the price
  // guide as it's said for each way of selling, with the price it suggests (priceGuideView())
  describeTags: [...MARKET_CATEGORIES, 'utes', 'nope', ''].map((cat) => ({ cat, out: describeTagsFor(cat).map((g) => ({ key: g.key, tags: g.tags.map((t) => t.key) })) })),
  priceGuideView: GUIDE_CASES.flatMap((g) => ['auction', 'classified', 'buynow'].map((sale) => ({ g, sale, out: priceGuideView(g, sale) }))),
  textOn: ['#FFFFFF', '#1D1D1F', '#FF7A2F', '#3558F0', '#B8E62E', '#7a42e0', 'FFC93C', '#777777', '#767676', null, 'nope', '#FFF'].map((hex) => ({ hex, out: textOn(hex) })),
  // List an item (sellWords.ts, listItem.ts, listingPlans.ts): the sentences with a number or a name in them, a suggested
  // title, the hours, when a listing listed now would close (each state's own clock, daylight saving included), and the
  // plan picker's lines
  sell: {
    kind: [...new Set(DISCOVER_ORDER.map((c) => CAT[c].one))].map((one) => ({ one, out: LIST_WORDS.kind(one) })),
    photosLine: [[10, 'car', false], [20, 'boat', false], [10, 'part', true]].map(([max, one, parts]) => ({ max, one, parts, out: LIST_WORDS.photosLine(max, one, parts) })),
    photosMost: [10, 20].map((max) => ({ max, out: LIST_WORDS.photosMost(max) })),
    adding: [1, 3].map((n) => ({ n, out: LIST_WORDS.adding(n) })),
    showPhoneHint: ['0412 345 678', ''].map((mobile) => ({ mobile, out: LIST_WORDS.showPhoneHint(mobile) })),
    phoneShown: ['0412345678', '+61 412 345 678', '61412345678', '0733334444', '', ' ring me '].map((raw) => ({ raw, out: phoneShown(raw) })),
    askingRuns: [90, 30].map((days) => ({ days, out: LIST_WORDS.askingRuns(days) })),
    days: [[14, 14], [7, 14], [30, 14]].map(([d, usual]) => ({ d, usual, out: LIST_WORDS.days(d, usual) })),
    takeTitle: ['2018 Toyota HiLux SR5'].map((t) => ({ t, out: LIST_WORDS.takeTitle(t) })),
    closesLine: ['Friday 25 December at 7pm Brisbane time'].map((when) => ({ when, out: LIST_WORDS.closesLine(when) })),
    closesBuy: ['Friday 25 December at 7pm Brisbane time'].map((when) => ({ when, out: LIST_WORDS.closesBuy(when) })),
    // a live listing, changed until the first bid (migration 57)
    kindLive: [['Cars', 'car'], ['Car parts', 'part']].map(([label, one]) => ({ label, one, out: LIST_WORDS.kindLive(label, one) })),
    closesLive: ['Saturday 26 December at 7pm Melbourne time'].map((when) => ({ when, out: LIST_WORDS.closesLive(when) })),
    saved: [[null, null, false], ['$20', null, false], [null, 'Monday 28 December at 7pm Brisbane time', false], ['$9.50', 'Monday 28 December at 7pm Brisbane time', false],
      ['$20', null, true], ['$9.50', 'Monday 28 December at 7pm Brisbane time', true]].map(([paid, closes, account]) => ({ paid, closes, account, out: LIST_WORDS.saved(paid, closes, account) })),
    payAndSave: [20, 9.5].map((due) => ({ due, out: LIST_WORDS.payAndSave(due) })),
    titleExample: [...DISCOVER_ORDER, ''].flatMap((category) => [null, '2019 Isuzu NPR 300'].map((suggestion) => ({ category, suggestion, out: LIST_WORDS.titleExample(category, suggestion) }))),
    suggestTitle: [
      { category: 'cars', year: '2018', make: 'Toyota', model: 'HiLux', variant: 'SR5', kind: 'ute' },
      { category: 'cars', year: '', make: ' Toyota ', model: '', variant: '  ', kind: '' },
      { category: 'car-parts', year: '', make: 'Toyota', model: 'HiLux', variant: '', kind: '' },
      { category: 'trucks', year: '2019', make: 'Isuzu', model: 'NPR 300 Crew Cab Tipper Long Wheelbase with the lot', variant: 'Premium Auto Tray Body', kind: '' },
    ].map((form) => ({ form, out: suggestTitle(form) })),
    // the title from the details, only while theirs leaves some of it out; and what a title says, in the details it
    // leaves empty (never over what the seller typed: register section 105)
    offerTitle: [['2018 Toyota HiLux SR5', '2018', 'Toyota', 'HiLux', ''], ['toyota hilux, 2018 sr5!', '2018', 'Toyota', 'HiLux', 'SR5'], ['HiLux', '2018', 'Toyota', 'HiLux', ''], ['', '', 'Toyota', '', ''], ['', '', '', '', ''],
      ['Yamaha T7 2021', '2021', 'Yamaha', 'T\u00e9n\u00e9r\u00e9 700', '']]
      .flatMap(([title, year, make, model, variant]) => ['cars', 'car-parts'].map((category) => ({ category, title, year, make, model, variant, kind: '' })))
      .map((form) => ({ form, out: offerTitle(form) })),
    fillFromTitle: [
      [{ category: 'cars' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, {}],
      [{ category: 'cars', year: '2017', model: ' ' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, {}],
      [{ category: 'car-parts' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, {}],
      [{ category: 'cars', year: '2018', make: 'Toyota', model: 'HiLux' }, { year: '2015', make: 'Ford', model: '' }, { year: '2018', make: 'Toyota', model: 'HiLux' }],
      [{ category: 'cars', year: '2018', make: 'Toyota', model: '' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, { year: '2018', make: 'Toyota', model: 'HiLux' }],
      [{ category: 'cars', year: '2018', make: 'Toyota', model: '' }, { year: '2018', make: 'Toyota', model: 'Kluger' }, { year: '2018', make: 'Toyota', model: 'HiLux' }],
      [{ category: 'car-parts', year: '2018', make: 'Toyota', model: 'HiLux' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, { year: '2018', make: 'Toyota', model: 'HiLux' }],
      [{ category: 'boats', make: 'Quintrex' }, { year: '', make: '', model: '' }, {}],
      [{ category: '' }, { year: '2018', make: 'Toyota', model: 'HiLux' }, {}],
    ].map(([form, says, before]) => {
      const { form: out, filled } = fillFromTitle({ ...BLANK_LISTING, ...form }, says, before);
      return { form, says, before, out: { year: out.year, make: out.make, model: out.model }, filled, shown: filledIn(out, filled) };
    }),
    hourLabel: Array.from({ length: 24 }, (_, h) => ({ h, out: hourLabel(h) })),
    closeAt: [
      [NOW, 7, 19, 'QLD'], [NOW, 7, 19, 'NSW'], [NOW, 7, 19, 'WA'], [NOW, 14, 20, 'SA'], [NOW, 10, 9, 'NT'], [NOW, 21, 21, 'TAS'], [NOW, 3, 12, 'ACT'],
      ['2026-09-30T02:00:00.000Z', 5, 19, 'NSW'], ['2027-03-31T02:00:00.000Z', 5, 19, 'VIC'], ['2026-12-18T15:30:00.000Z', 2, 0, 'QLD'],
      [NOW, 1, 19, 'QLD'], [NOW, 45, 19, 'QLD'], [NOW, null, null, null], [NOW, 0, 25, 'nsw'], [NOW, 5, -1, 'XX'],
    ].map(([start, days, hour, state]) => {
      const at = closeAt(new Date(start), days, hour, state);
      return { start, days, hour, state, out: at.toISOString(), label: closeLabel(at, state), closes: closesLine(at, state) };
    }),
    // the bid box's countdown in words (timeLeft() in src/lib/format.ts), in seconds
    timeLeft: [0, -5, 1, 59, 60, 61, 3599, 3600, 3661, 7322, 86399, 86400, 90061, 1_209_599, (13 * 86400) + (23 * 3600) + (56 * 60) + 30]
      .map((s) => ({ s, out: timeLeft(s * 1000) })),
    plan: {
      closesLine: ['Monday 21 December at 7pm Brisbane time'].map((when) => ({ when, out: PLAN_WORDS.closesLine(when) })),
      askingLine: [90, 60].map((days) => ({ days, out: PLAN_WORDS.askingLine(days) })),
      pricedFor: ['$20,000 and over', 'Parts and accessories'].map((band) => ({ band, out: PLAN_WORDS.pricedFor(band) })),
      included: ['Premium', 'Standard'].map((pkg) => ({ pkg, out: PLAN_WORDS.included(pkg) })),
      subtitleHint: [70].map((max) => ({ max, out: PLAN_WORDS.subtitleHint(max) })),
      due: [0, 12, -1].map((due) => ({ due, out: PLAN_WORDS.due(due) })),
      under: [[49, false, false, false], [49, true, false, false], [0, false, false, false], [29, false, true, false], [39, false, false, true], [0, false, true, true], [49, false, false, true, { classified_days: 60, renew_window_days: 30, renew_days: 14 }], [19, false, false, false, { free_relist_days: 45 }]]
        .map(([due, onAccount, live, asking, prices]) => ({ due, onAccount, live, asking, prices: prices || null, out: planUnder({ due, onAccount, live, asking, prices }) })),
      fromBalance: ['$51', '$0.45'].map((balance) => ({ balance, out: PLAN_WORDS.fromBalance(balance) })),
      balanceShort: ['$5'].map((balance) => ({ balance, out: PLAN_WORDS.balanceShort(balance) })),
      go: [[49, true, false], [0, true, false], [12.5, true, true], [0, true, true], [49, false, false], [0.45, true, false]].map(([due, fromBalance, live]) => ({ due, fromBalance, live, out: PLAN_WORDS.go(due, fromBalance, live) })),
      notLive: ['it needs at least one photo'].map((why) => ({ why, out: PLAN_WORDS.notLive(why) })),
    },
  },
  // My listings (sellWords.ts, listItem.ts, listingPlans.ts): the sentences with a number, a name or a date in them, the
  // tab it opens on, whether a live listing can still be edited, and what a plan and a run are called
  mine: {
    noneInTab: MY_TABS.map(([, label]) => ({ label, out: MY_WORDS.noneInTab(label) })),
    reserveMet: [null, true, false].map((met) => ({ met, out: MY_WORDS.reserveMet(met) })),
    passedBids: [16000, 999.5].map((bid) => ({ bid, out: MY_WORDS.passedBids(bid) })),
    paidFor: [['Basic', 'Runs 7 days, closing at 7pm'], ['Premium + Highlight', 'Listed for 90 days']].map(([plan, run]) => ({ plan, run, out: MY_WORDS.paidFor(plan, run) })),
    referred: [[16000, '2026-12-20T09:00:00Z'], [16000, null], [8250, '2026-12-31T14:30:00Z']].map(([bid, by]) => ({ bid, by, out: MY_WORDS.referred(bid, by) })),
    offers: ['2026-12-21T01:00:00Z', null].map((by) => ({ by, out: MY_WORDS.offers(by) })),
    given: [['Premium', 'We took your listing down by mistake.'], ['Basic + Home page + Highlight', 'Sorry about the wait'], ['Premium', '']].map(([plan, why]) => ({ plan, why, out: MY_WORDS.given(plan, why) })),
    bidsTitle: [1, 12].map((n) => ({ n, out: MY_WORDS.bidsTitle(n) })),
    feeInvoice: [[false, false, false], [false, true, false], [true, true, false], [false, false, true], [true, false, true]].map(([raised, upgrade, refunded]) => ({ raised, upgrade, refunded, out: MY_WORDS.feeInvoice(raised, upgrade, refunded) })),
    listedFor: [90, 30].map((days) => ({ days, out: MY_WORDS.listedFor(days) })),
    ended: [[45, 30]].map(([window, days]) => ({ window, days, out: MY_WORDS.ended(window, days) })),
    takenDown: [true, false].map((sold) => ({ sold, out: MY_WORDS.takenDown(sold) })),
    accept: [[16000, true], [16000, false]].map(([amount, referral]) => ({ amount, referral, out: DECIDE.accept(amount, referral) })),
    acceptAsk: [16000].map((amount) => ({ amount, out: DECIDE.acceptAsk(amount) })),
    declineAsk: [16000].map((amount) => ({ amount, out: DECIDE.declineAsk(amount) })),
    offerAt: [[14500, '2026-12-19T03:15:00Z'], [14500, null]].map(([amount, when]) => ({ amount, when, out: DECIDE.offerAt(amount, when) })),
    reserveTitle: [[20000, false], [15000, true]].map(([reserve, met]) => ({ reserve, met, out: RESERVE_WORDS.title(reserve, met) })),
    sellAt: [16000].map((bid) => ({ bid, out: RESERVE_WORDS.sellAt(bid) })),
    lowerAsk: [18000].map((to) => ({ to, out: RESERVE_WORDS.lowerAsk(to) })),
    sellAsk: [16000].map((bid) => ({ bid, out: RESERVE_WORDS.sellAsk(bid) })),
    lowered: [[18000, false], [16000, true]].map(([to, met]) => ({ to, met, out: RESERVE_WORDS.lowered(to, met) })),
    sold: [[25000, '2026-12-22T00:00:00Z'], [25000, null]].map(([price, by]) => ({ price, by, out: SALE_WORDS.sold(price, by) })),
    // Buy Now only (migration 89): each purchase a sale of its own
    soldSome: [[2, 64, '2026-12-22T00:00:00Z'], [12, 1234.5, null]].map(([quantity, price, by]) => ({ quantity, price, by, out: SALE_WORDS.soldSome(quantity, price, by) })),
    soldOf: [[0, 5], [3, 10], [1000, 1000]].map(([sold, quantity]) => ({ sold, quantity, out: MY_WORDS.soldOf(sold, quantity) })),
    salesTitle: [1, 12].map((n) => ({ n, out: MY_WORDS.salesTitle(n) })),
    saleLine: [[2, 64, '2026-12-18T06:00:00Z'], [1, 35, '2026-12-18T14:30:00Z'], [12, 1234.5, null]].map(([quantity, price, at]) => ({ quantity, price, at, out: MY_WORDS.saleLine(quantity, price, at) })),
    relistLeft: [1, 7].map((left) => ({ left, out: MY_WORDS.relistLeft(left) })),
    questionsTitle: [0, 1, 3].map((open) => ({ open, out: SELLER_Q.title(open) })),
    answered: [2].map((n) => ({ n, out: SELLER_Q.answered(n) })),
    askedDay: ['2026-12-18T06:00:00Z', '2026-12-18T14:30:00Z', '2026-01-01T13:59:00Z', null].map((iso) => ({ iso, out: askedDay(iso) })),
    asked: ['18 Dec'].map((day) => ({ day, out: SELLER_Q.asked(day) })),
    tab: [
      [null, {}], [null, { referred: 1, active: 2 }], [null, { active: 2, sold: 1 }], [null, { sold: 1, pending: 1 }], [null, { pending: 1 }],
      ['sold', { active: 3 }], ['nope', { active: 3 }], ['', { unsold: 2 }],
    ].map(([asked, counts]) => ({ asked, counts, out: myListingsTab(asked, counts) })),
    editState: [
      { status: 'live', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: 0 }, { status: 'live', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: 2 },
      { status: 'live', live_state: null, ends_at: '2026-12-18T05:59:00Z', bid_count: 0 }, { status: 'live', live_state: 'open', ends_at: '2026-12-25T09:00:00Z', bid_count: 0 },
      { status: 'sold', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: 0 }, { status: 'live', live_state: null, ends_at: null, bid_count: 0 },
      { status: 'live', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: '3' },
      // Buy Now only (migration 89): open until the first sale
      { status: 'live', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: 0, method: 'buynow', quantity_sold: 0 },
      { status: 'live', live_state: null, ends_at: '2026-12-25T09:00:00Z', bid_count: 0, method: 'buynow', quantity_sold: 2 },
      { status: 'live', live_state: null, ends_at: '2026-12-18T05:59:00Z', bid_count: 0, method: 'buynow', quantity_sold: 1 },
    ].map((lot) => ({ lot, now: NOW, out: editState(lot, nowMs) })),
    planName: [{ package: 'basic', extras: [] }, { package: 'premium', extras: ['highlight', 'feature'] }, { package: 'standard', extras: ['subtitle', 'highlight'] },
      { package: 'nope', extras: ['feature', 'feature', 'nope'] }, {}].map((plan) => ({ plan, out: planName(plan) })),
    runLine: [[7, 19], [null, null], [30, 0], [14, 12]].map(([days, hour]) => ({ days, hour, out: runLine(days, hour) })),
  },
};

const out = {
  filterKeys: [...FILTER_KEYS],
  sorts: SORTS.map(([k]) => k),
  // the distances a search near a place can reach (migration 123; places.ts NEAR_WITHIN)
  nearWithin: NEAR_WITHIN.map(([k]) => k), nearDefault: NEAR_DEFAULT,
  // Pick-up near me's words (migration 125; places.ts NEAR_ME): POST /api/places/nearest's answers
  nearMe: NEAR_ME,
  howSold: HOW_SOLD.map(([k]) => k),
  categories: Object.keys(CAT),
  states: Object.keys(STATE_NAMES),
  fuels: FUELS.map(([k]) => k),
  licences: LICENCES.map(([k]) => k),
  // the alerts a member chooses (src/lib/alerts.ts) and the watchlist reminders (src/lib/reminders.ts)
  alertKinds: [...ALERT_KINDS],
  remindHours: [...REMIND_HOURS],
  // List an item (src/lib/listItem.ts; ListItem.cs): each category's words and fields, the blank form, the steps
  listItem: {
    categories: Object.fromEntries(Object.entries(CAT).map(([k, c]) => [k, { one: c.one, usage: c.usage, extras: c.extras, silhouette: c.silhouette, backdrop: c.backdrop,
      kinds: c.kinds.map(([kind]) => kind), road: isRoadVehicle(k),
      // parts and gear: the details asked besides new or used, and whether its make is its own brand
      parts: isPartsCategory(k) ? partRows(k).flatMap((r) => r.of) : null, ownBrand: isPartsCategory(k) && ownBrand(k) }])),
    // new, a demonstrator or used (src/lib/newOrUsed.ts; migration 168): what never says, the most a new one has on it, and what's wrong
    condition: { all: CONDITIONS.map(([k]) => k), never: NO_CONDITION, kmMax: NEW_KM_MAX, errors: CONDITION_ERRORS },
    blank: BLANK_LISTING, steps: LIST_STEPS.map(([k]) => k), states: LIST_STATES, payMethods: PAY_METHODS.map(([k]) => k), pickups: PICKUP.map(([k]) => k),
    sellerAcks: MARKET_SELLER_ACKS.map(([k]) => k), termsVersion: MARKET_TERMS_VERSION,
    // what a seller writes, checked the way the reference site checks it (src/lib/listingWords.ts; migration 112): the subtitle's
    // length, a word's, a subtitle's marks, and a business's buyers' rights, each refusal with "{where}" for its place
    subtitleMax: SUBTITLE_MAX, wordMax: WORD_MAX,
    listingWords: { ...Object.fromEntries(Object.entries(LISTING_WORDS).filter(([, v]) => typeof v === 'string')), rights: LISTING_WORDS.rights('{where}'),
      storeRights: LISTING_WORDS.storeRights('{where}') },
    listingRx: { longWord: LONG_WORD, marks: SUBTITLE_MARKS, split: RIGHTS_SPLIT, lawful: RIGHTS_LAWFUL, excluded: RIGHTS_EXCLUDED },
    // where on a business's store page or in its enquiry forms the words are (migration 114), a page by its "{title}"
    storeWhere: { ...Object.fromEntries(Object.entries(STORE_WORDS_WHERE).filter(([, v]) => typeof v === 'string')), page: STORE_WORDS_WHERE.page('{title}') },
  },
  // the listing packages and extras (src/lib/listingPlans.ts; Plans.cs)
  plans: {
    packageKeys: PACKAGE_KEYS, extraKeys: PLAN_EXTRAS, included: INCLUDED,
    packageNames: Object.fromEntries(Object.entries(PACKAGES).map(([k, v]) => [k, v.name])), extraNames: Object.fromEntries(Object.entries(EXTRAS).map(([k, v]) => [k, v.name])),
    runDaysMin: RUN_DAYS_MIN, runDaysMax: RUN_DAYS_MAX, subtitleMax: SUBTITLE_MAX, partsBand: PARTS_BAND, defaultBands: DEFAULT_BANDS,
  },
  // the ad spots a banner view can be counted in (src/lib/ads.ts)
  ads: {
    spots: AD_SPOT_KEYS, link: rx(AD_LINK), defaults: AD_DEFAULTS, contact: rx(AD_EMAIL),
    // a banner's checks before it's saved (bannerProblem()) and its images (/api/admin/ad-image)
    sizes: Object.fromEntries(Object.entries(AD_SIZES).map(([k, v]) => [k, { w: v.w, h: v.h }])),
    spotSizes: Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, [...AD_SPOTS[k].boxes.map(([size]) => size), ...(AD_SPOTS[k].also ?? [])]])),
    checks: AD_CHECK_KEYS, errors: Object.fromEntries(AD_ERRORS), imageNeeded: AD_IMAGE_NEEDED, imagePath: rx(AD_IMAGE_PATH), imageMax: AD_IMAGE_MAX,
    // a native ad (migration 120): its own checks, and the reference site's limits on its words (nativeProblem())
    nativeChecks: AD_NATIVE_CHECK_KEYS, nativeMax: NATIVE_MAX, nativeMin: NATIVE_MIN,
    // ads in the apps (migration 121; adOptions.ts): what someone reporting an ad can say, and the API's own refusals
    report: { reasons: AD_REPORT_KEYS, noteMax: AD_REPORT_NOTE_MAX, errors: AD_REPORT_ERRORS },
    // a large banner's video (migration 146): its own checks, where it's kept, its limits and refusals (Mp4.cs reads the
    // file), what its player counts, and the size it's counted at
    videoChecks: AD_VIDEO_CHECK_KEYS, videoPath: rx(AD_VIDEO_PATH), videoLimits: VIDEO_LIMITS, videoErrors: AD_VIDEO_ERRORS, videoEvents: AD_VIDEO_EVENTS, largeSize: LARGE_SIZE,
  },
  // a member's enquiry to a partner (/api/leads; src/lib/partners.ts; PartnerWords.cs)
  partners: { kinds: LEAD_KINDS, fields: LEAD_FIELDS, kindNoun: KIND_NOUN },
  // the alerts people can turn off: their messages carry the opt-out link (src/lib/outboxWords.ts; OutboxWords.cs)
  outbox: { optional: [...OPTIONAL] },
  // where a visit came from and what kind of page and device it is (src/lib/traffic.ts; Traffic.cs)
  traffic: {
    sources: SOURCES, search: SEARCH.map(([re, s]) => [rx(re), s]), social: SOCIAL.map(([re, s]) => [rx(re), s]), webmail: rx(WEBMAIL), tablet: rx(TABLET),
    mobile: rx(MOBILE), bot: rx(BOT), lotPath: rx(LOT_PATH), pages: PAGES, private: rx(PRIVATE), appAgent: rx(APP_AGENT), regions: AU_REGIONS,
    browsers: BROWSERS.map(([re, s]) => [rx(re), s]), linkBot: rx(LINK_BOT), prefetch: rx(PREFETCH),
  },
  // error reports, cleaned and grouped (src/lib/errorTrack.ts; ErrorTrack.cs)
  errorTrack: {
    urlQuery: rx(URL_QUERY), ownAssets: rx(OWN_ASSETS), email: rx(EMAIL), jwt: rx(JWT), bearer: rx(BEARER), secret: rx(SECRET), uuid: rx(UUID), isUuid: rx(IS_UUID),
    longToken: rx(LONG_TOKEN), number: rx(NUMBER), digits: rx(DIGITS), normalise: NORMALISE.map(([re, to]) => [rx(re), to]),
    noise: Object.fromEntries(Object.entries(NOISE).map(([k, re]) => [k, rx(re)])),
  },
  // a member's details (/api/profile: the state they live in, src/lib/grades.ts) and a business membership's (memberWords.ts,
  // migration 87): the words for each field the API checks before profile_business(), which are the database's own
  profile: {
    states: PROFILE_STATES,
    membership: { name: MEMBERSHIP_WORDS.nameError, abn: MEMBERSHIP_WORDS.abnError, gst: MEMBERSHIP_WORDS.gstError, agree: MEMBERSHIP_WORDS.agreeError },
    // a date of birth that's asked for again (migration 183)
    birthday: { again: BIRTHDAY.again, other: BIRTHDAY.other, tries: BIRTHDAY.tries },
  },
  // 360° spins (src/lib/spins.ts; Words/Spins.cs, migration 88): how many pictures, how big, and what the API says
  spins: { limits: { ...SPIN_LIMITS }, words: SPIN_WORDS },
  // 360° spins of the inside (src/lib/insides.ts; Words/Insides.cs, migration 136): the two pictures' sizes and limits, and what the API says
  insides: { limits: { ...INSIDE_LIMITS, qualities: [...INSIDE_LIMITS.qualities] }, words: INSIDE_WORDS },
  // the background blur (src/lib/spinBlur.ts; Words/SpinBlur.cs, migration 144): the pictures sent to find what's listed, what's
  // kept sharp and how it's blurred, how many a member and the site can, and what the API says
  spinBlur: { limits: { ...BLUR_LIMITS, around: { ...BLUR_LIMITS.around } }, words: BLUR_WORDS },
  // photos at the size they're shown (src/lib/photoSizes.ts; Words/Photos.cs): the widths, and which addresses can be
  // asked for one (case-insensitive), for the email cards' photos
  photos: { widths: [...PHOTO_WIDTHS], resizable: PHOTO_RESIZABLE.source },
  // a listing's video (src/lib/listingVideo.ts; Words/ListingVideo.cs, migration 124): the links a seller pastes (run with
  // JavaScript's meaning), and what the API says before the database does
  video: { rx: { ...VIDEO_RX }, hosts: [...VIDEO_HOSTS], shortHosts: [...VIDEO_SHORT_HOSTS],
    words: { notYouTube: VIDEO_WORDS.notYouTube, cantPlay: VIDEO_WORDS.cantPlay, added: VIDEO_WORDS.added, removed: VIDEO_WORDS.removed } },
  // dispute reports (src/lib/disputes.ts; Words/Disputes.cs, migration 96): how much a report takes, and what the API says
  disputes: { limits: { ...DISPUTE_LIMITS }, words: DISPUTE_ERRORS },
  // saved cards (src/lib/savedCards.ts; Words/SavedCards.cs, migration 132): how many, and what the API says
  cards: { limits: { ...SAVED_CARD_LIMITS }, words: SAVED_CARD_SAID },
  // saved searches that say how many are new (src/lib/savedSearches.ts, migration 153): the most a count shows, and what the
  // API says itself
  saved: { most: SAVED_SEARCH_LIMITS.most, words: { gone: SAVED_SEARCHES.gone, login: SAVED_SEARCHES.login } },
  // AutoPay (src/lib/autopay.ts; Words/AutoPay.cs, migration 133): its rules, and what the API says
  autopay: { limits: { ...AUTOPAY_LIMITS }, words: AUTOPAY_SAID },
  // Listings you might like by email (src/lib/suggestEmails.ts; Words/SuggestEmails.cs, migration 135): its limits and words
  suggestEmail: { limits: { ...SUGGEST_EMAIL_LIMITS }, words: SUGGEST_EMAIL },
  // promotions for dealers (src/lib/promotions.ts; Words/Promotions.cs, migration 148): the packages that include them,
  // their limits, and the words of the email about a business
  promotions: { levels: [...PROMOTION_LEVELS], limits: { ...PROMOTION_LIMITS }, words: DISCOVER_EMAIL },
  // search by photo (src/lib/photoSearch.ts; Search/PhotoSearch.cs, register section 82): what Claude is told and the tool
  // it answers with, the categories it can answer with and each one's kinds (the marketplace's, utes and vans kinds of
  // car), the parts categories, its limits, and what the API says
  photo: { system: photoSystem(), tool: photoTool(), toolName: PHOTO_TOOL, ask: PHOTO_ASK, limits: { ...PHOTO_LIMITS },
    categories: [...MARKET_CATEGORIES], kinds: Object.fromEntries(MARKET_CATEGORIES.map((k) => [k, (CAT[k]?.kinds ?? []).map(([key]) => key)])),
    parts: MARKET_CATEGORIES.filter((k) => isPartsCategory(k)), words: { widened: PHOTO_SEARCH.widened }, said: PHOTO_SAID },
  // writing a listing's description with Claude (src/lib/describe.ts; Words/Describe.cs, register section 92): what
  // Claude is told and the tool it answers with, what's asked, the limits, what each detail is called, each category's
  // name and its kinds' names, the gearboxes' names, what can be picked, what's added when a description broke a rule,
  // and what the API says; and the price guide's limits (src/lib/priceGuide.ts, migration 143)
  describe: { system: describeSystem(), tool: describeTool(), toolName: DESCRIBE_TOOL, ask: DESCRIBE_ASK, sent: DESCRIBE_SENT, limits: { ...DESCRIBE_LIMITS }, facts: DESCRIBE_FACTS,
    categories: Object.fromEntries(MARKET_CATEGORIES.map((k) => [k, { label: CAT[k].label, kinds: Object.fromEntries(CAT[k].kinds) }])),
    transmissions: Object.fromEntries(SELL_TRANSMISSIONS), groups: describeGroups(), again: DESCRIBE_AGAIN, said: DESCRIBE_SAID },
  priceGuide: { limits: { ...PRICE_GUIDE_LIMITS }, said: { many: PRICE_GUIDE.many } },
  // Value my car (src/lib/carValue.ts; Words/CarValue.cs, migration 161): the kinds it prices, its limits and what the API says
  carValue: { categories: VALUE_CATEGORIES, limits: { ...VALUE_LIMITS }, said: { ...VALUE_SAID, off: VALUE_PAGE.off } },
  // background checks (src/lib/background.ts; Words/Background.cs, migration 157): which listings have one, what's wrong with
  // a plate or VIN, the makes that go by more than one name, what's said when an offer turns something up, and the limits
  background: { categories: ROAD_VEHICLES, vinOptional: VIN_OPTIONAL, states: LIST_STATES, identity: IDENTITY, sameMakes: SAME_MAKES, offer: BACKGROUND_OFFER, said: BACKGROUND_SAID, limits: { ...BACKGROUND_LIMITS } },
  // what's bought on its own (src/lib/services.ts; Words/ServiceWords.cs, migration 159), and vehicle history reports
  // (src/lib/vehicleReport.ts; Words/VehicleReport.cs, migration 160): the sections' words, held by exported cases
  services: { names: SERVICE_NAMES, said: SERVICE_SAID, prices: DEFAULT_SERVICE_PRICES },
  // how an asking price shows (src/lib/priceWays.ts; Words/PriceWays.cs, migration 164): what each way's for, and what's wrong
  priceWays: { categories: PRICE_WAY_CATEGORIES, max: ASKING_MAX, errors: PRICE_WAY_ERRORS, words: { ...PRICE_WAYS } },
  // a business's pin on the map (src/lib/storeMap.ts; Words/StoreMapWords.cs, migration 166): how close each picture is and
  // its size, the picture a pin's put on over and how close that opens, and what the API says
  storeMap: { steps: MAP_STEPS, picture: { ...MAP_PICTURE }, pinPicture: { ...PIN_PICTURE }, pinZoom: { ...PIN_ZOOM }, said: { ...PIN_SAID } },
  // special and finance offers on a business's listings (src/lib/listingOffers.ts; Words/ListingOffers.cs, migration 163): the
  // buyer's sentences with their blanks, the loans a comparison rate's worked out on, its warning, and a picture's size
  listingOffers: { view: { ...OFFER_VIEW }, bases: COMPARISON_BASES, warning: COMPARISON_WARNING, picture: { ...OFFER_PICTURE_SIZE, said: OFFER_PICTURE } },
  // couriers (src/lib/courier.ts; Words/CourierWords.cs, migration 162)
  courier: { limits: COURIER_LIMITS, places: COURIER_PLACES, said: COURIER_SAID, signed: COURIER_FORM.signed, left: COURIER_FORM.left, estimate: ESTIMATE_WORDS, times: SHIP_TIMES.map(([k]) => k), states: Object.fromEntries(COURIER_PLACES.map((p) => [p.state, estimatePlace(p.state)])) },
  vehicleReport: { words: { ...HISTORY }, limits: { ...REPORT_LIMITS }, said: REPORT_SAID, title: REPORT_PAGE.title, 
    records: Object.fromEntries(['stolenYes', 'stolenNo', 'writtenNo', 'written', 'writtenHelp', 'owingYes', 'owingNo', 'owingHelp', 'owingNotHelp', 'registered', 'registeredIn', 'registeredUntil', 'registeredNo', 'suspended', 'suspendedHelp'].map((k) => [k, BACKGROUND[k]])) },
  // month-end (src/lib/monthEnd.ts; Words/MonthEnd.cs, migration 172): the report's words, held by exported cases, and the paper's
  monthEnd: { report: MONTH_END.report, paper: MONTH_END.paper, names: MONTH_END.names, ...Object.fromEntries(['closedBy', 'closedOn', 'notEnded', 'undone', 'undoneWhy'].map((k) => [k, MONTH_END[k]])) },
  // live chat (src/lib/chatWords.ts; Words/Chat.cs, migration 137): its limits, and what the API says of its own
  chat: { limits: { ...CHAT_LIMITS }, said: CHAT_SAID },
  // a business's online shop (src/lib/shopWords.ts; Words/Shops.cs, migration 139): its limits, what it reads and does in
  // each shop, and what the API says
  shops: { limits: { ...SHOP_LIMITS }, shopify: { ...SHOPIFY, scopes: [...SHOPIFY.scopes], topics: [...SHOPIFY.topics] },
    woo: { ...WOOCOMMERCE, topics: [...WOOCOMMERCE.topics] }, said: SHOP_SAID },
  // the status page kept apart from the site (src/lib/statusWords.ts; Words/StatusSiteTimes.cs): how often the API writes
  // it, and when the page and Site health say it's stopped
  statusSite: { times: { ...STATUS_SITE_TIMES } },
  // the backup city (src/lib/cityWords.ts; Words/CityWords.cs, migration 179): its limits, and what Site health says of each kind of backup
  city: { limits: { ...CITY_LIMITS }, health: BACKUP_HEALTH },
  // the parts that can be turned off in a hurry (src/lib/earlyWords.ts; Early/EarlyChecks.cs, migration 180), as Site health names them
  early: { switches: Object.fromEntries(SWITCH_KEYS.map((k) => [k, SWITCHES[k].name])) },
  // the companies we ask things of (src/lib/outside.ts; Words/OutsideWords.cs, migration 176): who each is, what stops
  // without it, what members are told, and what the status page says by itself
  outside: { companies: OUTSIDE, posts: outsidePosts(), trouble: OUTSIDE_TROUBLE },
  watch: { limits: { ...WATCH_LIMITS }, minute: { ...WATCH_MINUTE } },
  // stores (src/lib/stores.ts; Stores.cs) and the pictures they take (imageInfo() in src/lib/ads.ts)
  stores: { states: STORE_STATES, imageExt: IMAGE_EXT, imageMime: IMAGE_MIME, categories: MARKET_CATEGORIES, promo: STORE_PROMO_SIZE, words: STORE_SERVER_WORDS,
    postcodes: POSTCODE_RANGES, postcodeAlso: POSTCODE_ALSO, places: STATE_PLACES,
    // the makes a business can ask us to check (migration 111; dealerMakes.ts = Words/DealerMakes.cs): our makes list's,
    // for each kind, how many a store shows, and the database's refusals the API gives first, word for word
    makes: Object.fromEntries(makeChoices().map((g) => [g.key, g.makes])), makeKinds: MAKE_KINDS, makesMax: STORE_MAKES_MAX, makeErrors: MAKE_ERRORS },
  // dealer packages (src/lib/dealers.ts; Dealers.cs): the levels, their names, and Stripe's lines for a plan by the month
  dealers: { tiers: DEALER_TIERS, names: Object.fromEntries(DEALER_TIERS.map((t) => [t, DEALER_LEVELS[t].name])), words: DEALER_SERVER_WORDS,
    prices: DEALER_DEFAULT_PRICES, limits: DEALER_DEFAULT_LIMITS },
  // stock uploads and dealer feeds (src/lib/stockFile.ts; Words/Stock.cs): the file's columns and the other names each
  // goes by, what a cell can say, each category's own words, the declarations' keys and the API's words
  stock: {
    limits: STOCK_LIMITS, columns: STOCK_COLUMNS.map(({ key, head, names }) => ({ key, head, names })), photoColumn: rx(STOCK_PHOTO_COLUMN),
    values: STOCK_VALUES, categories: STOCK_CATEGORY_WORDS, acks: DEALER_STOCK_ACKS.map(([k]) => k), words: STOCK_WORDS,
  },
  // the partner API (src/lib/partnerApi.ts; Words/Partner.cs): its limits, scopes and words, and what it answers at
  // /api/partner/v1/metadata (a listing's fields, the categories it lists and their kinds, the words it reads)
  partner: { limits: PARTNER_LIMITS, scopes: PARTNER_SCOPES.map(([k]) => k), words: PARTNER_WORDS, metadata: partnerMetadata() },
  // the API for businesses (migration 140; src/lib/publicApi.ts): its limits, what it says, a listing's fields, the
  // declarations a member agrees to for the listings an application makes, and the catalogue (Words/PublicApi.cs)
  publicApi: { limits: API_LIMITS, words: API_WORDS, fields: API_FIELDS.map(([k]) => k), acks: API_ACKS.map(([k]) => k), catalogue: apiCatalogue(),
    termsVersion: MARKET_API_TERMS_VERSION },
  // monthly invoicing for businesses (src/lib/billing.ts; Words/Billing.cs): what the API says, the monthly invoice's
  // words with their blanks ({day}, {method} …), and the card brands' names
  billing: {
    said: BILLING_SAID,
    page: Object.fromEntries(['noCards', 'stripeFailed', 'nothing', 'methodSaved', 'paid'].map((k) => [k, INVOICING_PAGE[k]])),
    invoice: Object.fromEntries(Object.entries({
      ...ACCOUNT_INVOICE, continued: ACCOUNT_INVOICE.continued('{number}'), due: ACCOUNT_INVOICE.due('{day}'), take: ACCOUNT_INVOICE.take('{method}', '{day}'),
      transfer: ACCOUNT_INVOICE.transfer('{bank}', '{bsb}', '{account}', '{ref}'), payid: ACCOUNT_INVOICE.payid('{payid}', '{ref}'),
      supplied: ACCOUNT_INVOICE.supplied('{legalName}', '{abn}', '{month}'),
    })),
    brands: BILLING_BRANDS,
  },
  // a store's monthly stats email (src/lib/storeStats.ts; StoreStats.cs): when shares show, the state names and the groups
  storeStats: { sharesFrom: STATS_SHARES_FROM, stateNames: STATE_NAMES, sources: STATS_SOURCES, devices: STATS_DEVICES },
  // what a card in a list needs of its listing (src/lib/cardFields.ts; PublicEndpoints.ListCard)
  listCards: { fields: CARD_FIELDS },
  // what the apps' settings are made from (src/lib/appConfig.ts; AppConfig.cs)
  appConfig: { defaultFees: DEFAULT_FEES, marketFees: MARKET_FEES, marketCategories: MARKET_CATEGORIES, marketStates: MARKET_STATES, lateBidMinutes: LATE_BID_MINUTES, busy: BUSY, tooFast: TOO_FAST, moving: MOVING, held: HELD, once: { ...ONCE },
    mechanicFeeDefault: MECHANIC_FEE_DEFAULT },
  // the plain-English search reader (parseQuery() in src/lib/search.ts; Search/Reader.cs): its patterns as written, the
  // words it knows (kinds, options, states, makes and their models, nicknames) and the words it leaves out
  reader: {
    rx: Object.fromEntries(Object.entries(READER_RX).map(([k, re]) => [k, rx(re)])),
    kindWords: KIND_WORDS, flagWords: FLAG_WORDS, stop: [...STOP], genericModels: [...GENERIC_MODELS], genericMakes: [...GENERIC_MAKES],
    nicknames: MODEL_NICKNAMES, stateWords: STATE_WORDS, makes: MAKES, makeAliases: MAKE_ALIASES, partsFor: PARTS_FOR,
    // what the search bar suggests as people type (suggest()): every category with its kinds, and every state's name
    categories: CATEGORIES.map((c) => ({ key: c.key, label: c.label, short: c.short, kinds: c.kinds })), stateNames: STATE_NAMES, sold: MARKET_CATEGORIES,
    // each state's council areas (districts.ts), for the places in what's typed (Search/PlaceReader.cs)
    districts: DISTRICTS,
  },
  // a category from a listing's title (readTitle() in src/lib/titleCategory.ts; Search/TitleReader.cs, register section 105):
  // its patterns as written, what the words in a title name, and the kind each model usually is
  titles: {
    limits: TITLES.TITLE_LIMITS, rx: Object.fromEntries(Object.entries(TITLES.TITLE_RX).map(([k, re]) => [k, rx(re)])),
    codes: Object.fromEntries(Object.entries(TITLES.TITLE_CODES).map(([make, list]) => [make, list.map(([re, category, kind]) => ({ code: rx(re), category, kind: kind ?? '' }))])),
    words: TITLES.TITLE_WORDS, weak: TITLES.TITLE_WEAK, faint: TITLES.TITLE_FAINT, extras: TITLES.TITLE_EXTRAS, truckKinds: TITLES.TITLE_TRUCK_KINDS, describes: TITLES.TITLE_DESCRIBES,
    loose: TITLES.TITLE_LOOSE, consoles: TITLES.TITLE_CONSOLES, features: TITLES.TITLE_FEATURES, whole: TITLES.TITLE_WHOLE, wreck: TITLES.TITLE_WRECK, elsewhere: TITLES.TITLE_ELSEWHERE,
    makes: TITLES.TITLE_MAKES, models: TITLES.TITLE_MODELS, kinds: TITLES.MODEL_KINDS,
    // a part goes with what it's for: a boat's motors, the kinds a part has in another category, and gear's and boat
    // parts' own brands (src/lib/vehicles.ts)
    motors: TITLES.TITLE_MOTORS, partKinds: TITLES.TITLE_PART_KINDS, brands: PART_BRANDS, partsCategories: PARTS_CATEGORIES,
  },
  // what the sitemap lists (src/lib/sitemap.ts; the API's /api/sitemap): sold listings for this many days
  sitemap: { soldDays: SOLD_WINDOW_DAYS },
  // each state's clock and the name its time goes by ("Perth time"): TZ and ZONE in src/lib/listingPlans.ts
  zones: Object.fromEntries(Object.keys(TZ).map((s) => [s, { tz: TZ[s], name: ZONE[s] }])),
  // the paperwork's characters, their codes in the PDF standard fonts' encoding (WinAnsi) and the fonts' measurements
  paper: { chars: PAPER_CHARS, codes: chars.map((c) => glyphOf(PAPER_FONTS.regular, c).code), regular: metricsOf(PAPER_FONTS.regular), bold: metricsOf(PAPER_FONTS.bold) },
  // the clock's own words: each KPI's name and how it reads (src/lib/metrics.ts; Metrics.cs works each one out), the
  // marketplace's own (MARKET_KPIS), where new members come from, the KPIs the insights engine watches in each model and
  // the briefing's headline (src/lib/insightWords.ts), the marketplace's categories in their order, and where each of
  // Site health's fixes is done on each host (src/lib/healthChecks.ts)
  clock: {
    kpis: KPIS.map(({ key, label, group, fmt, good }) => ({ key, label, group, fmt, good })),
    marketKpis: MARKET_KPIS.map(({ key, label, group, fmt, good }) => ({ key, label, group, fmt, good })), sources: SOURCE_LABELS,
    movers: MOVERS, marketMovers: MARKET_MOVERS, ratio: RATIO_KPIS, headline: HEADLINE, discover: DISCOVER_ORDER, hostWords: HOST_WORDS,
  },
  // signing in, joining and the admins' two-step sign-in (src/lib/authWords.ts; AuthWords.cs): the words /api/auth
  // answers with, the shortest password, and the email and creator code checks
  auth: { words: AUTH_WORDS, labels: AUTH_LABELS, mail: AUTH_MAIL, passwordMin: PASSWORD_MIN, email: rx(EMAIL_RE), emailMax: EMAIL_MAX, creatorCode: rx(CODE_RE) },
  // admin's words (src/lib/adminWords.ts; AdminWords.cs): the door, Site health's buttons, the settings staff can
  // change, the one-press fixes, Claude Code's fix words (src/lib/claudeBrief.ts) and Ask Claude's prompt by host, its
  // tools (the code tools only with GitHub) and words (src/lib/askWords.ts; AskWords.cs)
  admin: {
    words: ADMIN_WORDS, settingKeys: SETTING_KEYS, quickFixes: QUICK_FIXES, fix: FIX_WORDS, issueHow: ISSUE_HOW, secret: rx(AUDIT_SECRET), sensitive: rx(SENSITIVE), readable: rx(READABLE),
    ask: {
      words: ASK_WORDS, prompt: ASK_PROMPT, base: { vercel: askBase('vercel'), cloud: askBase('cloud') }, tools: askTools(true),
      codeTools: askTools(true).map((t) => t.name).filter((n) => !askTools(false).some((t) => t.name === n)),
    },
    insights: { series: INSIGHT_SERIES, periods: INSIGHT_PERIODS },
    // the automatic checks (src/lib/screenWords.ts; ScreenWords.cs): what Claude is told for each kind, the tool it
    // answers with, what's asked after the material, and the limits
    screen: {
      system: { listing: screenSystem('listing'), question: screenSystem('question') },
      tool: { listing: screenTool('listing'), question: screenTool('question') },
      reasons: { listing: screenReasonsFor('listing'), question: screenReasonsFor('question') },
      ask: SCREEN_ASK, notes: SCREEN_NOTES, photo: SCREEN_PHOTO, limits: SCREEN_LIMITS,
    },
    auditTargets: AUDIT_TARGETS,
    // staff roles (migration 128; src/lib/staffRoles.ts; StaffRoles.cs): who can open each staff page and do each
    // action, and what the API says when it refuses
    staff: { pages: STAFF_PAGES, actions: STAFF_ACTIONS, settings: SETTING_ROLES, refusals: STAFF_REFUSALS, touch: STAFF_TOUCH, two: STAFF_TWO, details: STAFF_DETAILS, shown: STAFF_SHOWN, said: STAFF_SAID },
    // the staff's everyday actions (src/lib/adminActions.ts; AdminActions.cs)
    actions: { words: ACTION_WORDS, leadStatuses: LEAD_STATUSES, idStatuses: ID_STATUSES,
      // partners (the editor's fields and the features each kind compares) and the details staff correct on a listing
      partners: { kinds: PARTNER_KINDS, texts: PARTNER_TEXTS, numbers: PARTNER_NUMBERS, labels: PARTNER_LABELS,
        features: { insurance: INSURANCE_FEATURES, warranty: WARRANTY_FEATURES, inspection: INSPECTION_FEATURES }, states: PARTNER_STATES, categories: PARTNER_CATEGORIES },
      correctable: CORRECTABLE },
  },
  // the legal documents as the website writes them, {{TOKENS}} and [[tags]] and all (LEGAL_DOCS in
  // src/content/marketplace.ts): the API fills them the website's way (Words/Legal.cs) and serves them at /api/legal/{doc}
  legal: Object.fromEntries(Object.entries(LEGAL_DOCS).map(([k, d]) => [k, { version: d.version, html: d.html, content: d.content }])),
  // the words a saved search is named with (describe() in src/lib/search.ts; Words.Describe in C#)
  labels: {
    categories: Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])),
    kinds: CATEGORIES.map((c) => ({ cat: c.key, kinds: Object.fromEntries(c.kinds) })),
    fuels: Object.fromEntries(FUELS), trans: Object.fromEntries(TRANS), writeOffs: Object.fromEntries(WRITE_OFFS), safetyRatings: Object.fromEntries(SAFETY_RATINGS), conditions: Object.fromEntries(CONDITION_FILTERS), conditionWords: Object.fromEntries(CONDITIONS),
    howSold: Object.fromEntries(HOW_SOLD), endings: Object.fromEntries(ENDINGS),
  },
};
// The watch app's own copy (ios/Watch): only what it shows, so a watch has a fifth of it to read. The words it shares with
// the iPhone app (bidding, Buy Now, offers, getting it, a chat, a background check) are the same ones; its own are glanceWords.ts's
const wrist = {
  categories: apps.categories, zones: apps.zones, homeTiles: [], photos: apps.photos,
  words: {
    ...Object.fromEntries(['pickup', 'pay', 'header', 'notifications', 'watch', 'buy', 'acts', 'siri', 'background', 'chat', 'steady', 'live'].map((k) => [k, apps.words[k]])),
    mine: { offers: apps.words.mine.offers }, wrist: WRIST,
  },
};
const files = [
  [new URL('../src/Tyrebiter.Api/Search/shared.json', import.meta.url), out],
  [new URL('../../android/app/src/main/assets/shared.json', import.meta.url), apps],
  [new URL('../../ios/Tyrebiter/Resources/shared.json', import.meta.url), apps],
  [new URL('../../ios/Watch/Resources/shared.json', import.meta.url), wrist],
  [new URL('../../tests/fixtures/words/app.json', import.meta.url), appCases],
];
let stale = false;
for (const [file, data] of files) {
  const text = JSON.stringify(data, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-shared.mjs`); stale = true; }
  } else {
    fs.mkdirSync(new URL('.', file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log('wrote', file.pathname);
  }
}
if (stale) process.exit(1);
