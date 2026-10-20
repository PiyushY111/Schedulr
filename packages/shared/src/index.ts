// Browser-safe exports only. Node-only env loading lives at `@scheduler/shared/env`.
export { apiFailure, apiFailureSchema, apiSuccess } from './api/envelope';
export type { ApiErrorBody, ApiFailure, ApiMeta, ApiResponse, ApiSuccess } from './api/envelope';
export { isReservedUsername, RESERVED_USERNAMES } from './constants/reserved-usernames';
export { ERROR_CODES, ErrorCode, isErrorCode } from './errors/error-codes';
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordSchema } from './schemas/password';
export {
  displayNameSchema,
  emailSchema,
  forgotPasswordSchema,
  loginSchema,
  reauthSchema,
  meSchema,
  resetPasswordSchema,
  signupSchema,
  timeZoneSchema,
  verifyEmailSchema,
} from './schemas/auth';
export type { LoginInput, Me, ReauthInput, ResetPasswordInput, SignupInput } from './schemas/auth';
export {
  RECOVERY_CODE_COUNT,
  recoveryCodeSchema,
  TOTP_DIGITS,
  totpCodeSchema,
  TWO_FACTOR_NEXT,
  twoFactorCodeInputSchema,
  twoFactorVerifySchema,
} from './schemas/two-factor';
export type {
  RecoveryCodes,
  TwoFactorCodeInput,
  TwoFactorPending,
  TwoFactorSetup,
  TwoFactorStatus,
  TwoFactorVerifyInput,
} from './schemas/two-factor';
export { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, usernameSchema } from './schemas/username';
export {
  COLLECTIVE_MIN_HOSTS,
  EVENT_HOSTS_MAX,
  eventHostSchema,
  eventHostsSchema,
  eventHostsUpdateSchema,
  HOST_MODES,
  HOST_PRIORITIES,
} from './schemas/event-hosts';
export type { EventHost, EventHosts, EventHostsUpdate, HostMode } from './schemas/event-hosts';
export {
  inviteAcceptSchema,
  invitePreviewSchema,
  TEAM_INVITE_TTL_DAYS,
  teamInviteCreateSchema,
  teamInviteSchema,
  teamMemberSchema,
  teamOverviewSchema,
  USER_ROLES,
} from './schemas/team';
export type {
  InviteAcceptInput,
  InvitePreview,
  TeamInvite,
  TeamInviteCreateInput,
  TeamMember,
  TeamOverview,
  UserRole,
} from './schemas/team';
export { AUTH_TOKEN_TTL_MINUTES } from './constants/auth-tokens';
export type { AuthTokenPurpose } from './constants/auth-tokens';
export { normaliseUsername } from './schemas/username';
export {
  BIO_MAX_LENGTH,
  LOCALES,
  preferencesUpdateSchema,
  profileUpdateSchema,
  publicProfileSchema,
  TIME_FORMATS,
  usernameAvailabilityQuerySchema,
  usernameIssue,
  WEEK_STARTS,
} from './schemas/profile';
export type {
  PreferencesUpdate,
  ProfileUpdate,
  PublicProfile,
  UsernameIssue,
} from './schemas/profile';
export {
  changeEmailSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  deleteAccountSchema,
} from './schemas/account';
export type { ChangeEmailInput, ChangePasswordInput, DeleteAccountInput } from './schemas/account';
export {
  AVATAR_FORMATS,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIME_TYPES,
  AVATAR_ID_PATTERN,
  AVATAR_MIN_DIMENSION,
  AVATAR_OUTPUT_SIZE,
  AVATAR_ROUTE_PREFIX,
  buildAvatarUrl,
} from './media/avatar';
export { formatMinute, MINUTES_PER_DAY, normaliseRanges, parseTime } from './time-of-day';
export type { MinuteRange } from './time-of-day';
export { slugify } from './slugify';
export {
  hexColor,
  httpsUrl,
  ianaTimeZone,
  isoDate,
  minuteOfDay,
  slug,
  SLUG_MAX_LENGTH,
  timeRange,
} from './schemas/common';
export {
  DEFAULT_EVENT_COLOR,
  DURATION_MAX,
  DURATION_MIN,
  DURATIONS_MAX_COUNT,
  EVENT_KINDS,
  EVENT_VISIBILITIES,
  eventTypeActiveSchema,
  eventTypeCreateSchema,
  RESERVED_EVENT_SLUGS,
  eventTypeOrderSchema,
  eventTypeSchema,
  eventTypeUpdateSchema,
  MAX_EVENT_TYPES,
} from './schemas/event-type';
export type {
  EventTypeCreate,
  EventTypeOrder,
  EventTypeUpdate,
  EventTypeView,
} from './schemas/event-type';
export {
  DEFAULT_FOLLOW_UP,
  DEFAULT_REMINDERS,
  eventSettingsSchema,
  FOLLOW_UP_LIMITS,
  fromSettingsRow,
  REMINDER_LIMITS,
  SEAT_LIMITS,
  APPROVAL_EXPIRY_LIMITS,
  DEFAULT_RECURRING,
  RECURRENCE_FREQS,
  RECURRING_LIMITS,
  SLOT_STEPS,
  WAITLIST_LIMITS,
  toSettingsRow,
} from './schemas/event-settings';
export type {
  EventSettings,
  EventSettingsInput,
  RecurrenceFrequency,
  SettingsRow,
} from './schemas/event-settings';
export {
  isoWeekdaySchema,
  MAX_RANGES_PER_DAY,
  MAX_WEEKLY_RULES,
  scheduleCreateSchema,
  scheduleUpdateSchema,
  weeklyRuleSchema,
  weeklyRulesBodySchema,
  weeklyRulesSchema,
} from './schemas/schedule';
export type { ScheduleCreate, ScheduleUpdate, WeeklyRule } from './schemas/schedule';
export {
  MAX_OVERRIDE_DATES,
  MAX_OVERRIDE_RANGE_DAYS,
  overrideBulkSchema,
  overrideDatesSchema,
  overrideRangeQuerySchema,
  overrideSchema,
} from './schemas/date-override';
export type {
  OverrideBulk,
  OverrideDates,
  OverrideRangeQuery,
  OverrideView,
} from './schemas/date-override';
export { addDays, daysBetween, isoWeekday, todayIn } from './calendar-date';
export {
  MAX_SLOTS_RANGE_DAYS,
  slotSchema,
  slotsResponseSchema,
  UNAVAILABLE_REASONS,
} from './schemas/slots';
export type { Slot, SlotsResponse, UnavailableReason } from './schemas/slots';
export {
  CALLBACK_ERRORS,
  calendarPatchSchema,
  calendarSettingsSchema,
  destinationSchema,
} from './schemas/integrations';
export type {
  CalendarCallbackError,
  CalendarConnectionView,
  CalendarPatch,
  CalendarSettingsUpdate,
  CalendarView,
  IntegrationsView,
} from './schemas/integrations';
export * from './locations';
export * from './booking';
export type {
  PublicEventPage,
  PublicEventSummary,
  PublicHost,
  PublicProfilePage,
  PublicSessionAttendees,
  ShareMeta,
} from './schemas/public';
export {
  GLOBAL_RULE_TYPES,
  globalRuleConfigSchemas,
  globalRuleCreateSchema,
  globalRulePatchSchema,
  globalRuleSchema,
  isSingletonRuleType,
  parseStoredRule,
  RULE_LIMITS,
} from './rules/global-rule.schema';
export type {
  GlobalRule,
  GlobalRuleConfig,
  GlobalRuleCreate,
  GlobalRulePatch,
  GlobalRulePreview,
  GlobalRuleType,
  GlobalRuleView,
} from './rules/global-rule.schema';
export {
  countryCodeSchema,
  HOLIDAY_YEAR_MAX,
  HOLIDAY_YEAR_MIN,
  holidayImportSchema,
  holidayKeyPrefix,
  holidayOverrideKey,
  holidayQuerySchema,
  MAX_HOLIDAY_KEYS,
} from './schemas/holidays';
export type {
  HolidayCountryChoice,
  HolidayCountryOption,
  HolidayImport,
  HolidayImportResult,
  HolidayPreviewItem,
  HolidayQuery,
} from './schemas/holidays';
export { VACATION_MAX_DAYS, VACATION_MESSAGE_MAX, vacationCreateSchema } from './schemas/vacations';
export type {
  PublicVacation,
  VacationBookingInRange,
  VacationCreate,
  VacationCreated,
  VacationView,
} from './schemas/vacations';
export {
  BLOCK_TITLE_MAX,
  calendarBlockCreateSchema,
  calendarQuerySchema,
  externalEventIdSchema,
  MAX_BLOCK_DAYS,
  MAX_CALENDAR_RANGE_DAYS,
} from './calendar/calendar-item.schema';
export type {
  CalendarBlockCreate,
  CalendarBlockCreated,
  CalendarBlockItem,
  CalendarBookingItem,
  CalendarBusyItem,
  CalendarFocusItem,
  CalendarHolidayItem,
  CalendarItem,
  CalendarItemKind,
  CalendarMeta,
  CalendarQuery,
  CalendarResponse,
  CalendarSyncView,
  CalendarToday,
  CalendarVacationItem,
  PauseState,
  QuickBlockResult,
} from './calendar/calendar-item.schema';
export * from './notifications';
export * from './email-log';
export {
  LINK_MAX_DAYS_AHEAD,
  LINK_STATES,
  LINK_TOKEN_PATTERN,
  linkCreateSchema,
  linksQuerySchema,
  linkStateOf,
  ONE_OFF_MAX_WINDOWS,
  oneOffCreateSchema,
  SINGLE_USE_TOKEN_FIELD,
  timeWindowSchema,
} from './links';
export type {
  CreatedLink,
  CreatedOneOff,
  LinkCreate,
  LinksPage,
  LinksQuery,
  LinkState,
  OneOffCreate,
  PublicLinkInfo,
  PublicLinkPage,
  SingleUseLinkView,
  TimeWindow,
} from './links';
export {
  bestOptionIdOf,
  POLL_CHOICES,
  POLL_DEADLINE_GAP_MIN,
  POLL_MAX_INVITEES,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_STATUSES,
  pollCreateSchema,
  pollFinalizeSchema,
  pollInviteeSchema,
  pollScoreOf,
  pollsQuerySchema,
  pollUpdateSchema,
  voteCreateSchema,
  voteUpdateSchema,
} from './polls';
export type {
  CreatedPoll,
  FinalizedPoll,
  PollChoice,
  PollChoiceCounts,
  PollCreate,
  PollCreateInput,
  PollDetail,
  PollFinalize,
  PollInvitee,
  PollOptionAvailability,
  PollOptionView,
  PollsQuery,
  PollStatus,
  PollSummary,
  PollUpdate,
  PollVoterView,
  PublicPollOption,
  PublicPollView,
  VoteCreate,
  VoteUpdate,
  VoteView,
} from './polls';
export {
  SHARE_SNIPPET_TOKEN_FIELD,
  SNIPPET_HOLD_HOURS,
  SNIPPET_MAX_SLOTS,
  SNIPPET_MIN_SLOTS,
  SNIPPET_SLOT_STATUSES,
  SNIPPET_STATES,
  snippetCreateSchema,
  snippetSlotSchema,
  snippetsQuerySchema,
  snippetStateOf,
} from './snippets';
export type {
  CreatedSnippet,
  PublicSnippetInfo,
  PublicSnippetPage,
  SnippetCreate,
  SnippetCreateInput,
  SnippetLink,
  SnippetSlotStatus,
  SnippetsPage,
  SnippetsQuery,
  SnippetState,
  SnippetView,
} from './snippets';
export * from './embed';
