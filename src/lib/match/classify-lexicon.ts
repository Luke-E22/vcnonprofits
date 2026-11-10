// The phrase lists classify-text.ts reads. Pure data: to change how an organization is classified,
// change a phrase here and re-run the import. Phrases are lower case with no punctuation, because
// filings are not: "(s)" marks an optional ending, so "school(s)" is both forms.
//
// strong: says what the organization does on its own.
// medium: counts, but needs company when it only turns up in a program line.
// weak: a generic word. It supports a cause with better evidence, or one the IRS category already
// names, and never leads on its own.

import type { CauseKey } from '@/data/cause-areas';
import type { BeneficiaryKey, HorizonKey } from './types';

export type LexiconTier = 'strong' | 'medium' | 'weak';
export type TieredPhrases = Partial<Record<LexiconTier, readonly string[]>>;

function list(text: string): readonly string[] {
  return text
    .split(',')
    .map((phrase) => phrase.trim())
    .filter(Boolean);
}

export const CAUSE_LEXICON: Readonly<Record<CauseKey, TieredPhrases>> = {
  arts_culture: {
    strong: list(`
      performing arts, visual arts, fine arts, arts education, arts organization(s), arts council,
      arts center(s), art center(s), art museum(s), art gallery, art galleries, art exhibit(s),
      art exhibition(s), art show(s), art class(es), arts and culture, art and culture, museum(s),
      symphony, symphonies, philharmonic, orchestra(s), opera, ballet(s), theatre(s), theater(s),
      musical theatre, chorale, chorus, choir(s), choral, film festival(s), film society,
      historical society, historical societies, historic preservation, historical preservation,
      cultural arts, cultural center(s), cultural heritage, folklorico, mariachi, potter(s),
      pottery, ceramic(s), sculpture(s), painter(s), poetry, poet(s), artist(s), music education,
      music program(s), music school, dance company, dance school, dance studio, concert series,
      jazz, marching band, school band, band booster(s), music booster(s), choir booster(s),
      instrumental music, musical instrument(s), music department, playwright(s), shakespeare,
      native american ceremon(y), native american ceremon(ies), archaeology, archaeological,
      theatrical, musicals, repertoire
    `),
    medium: list(`
      art, arts, music, musical, musician(s), dance, dancer(s), dancing, film(s), filmmaker(s),
      cinema, drama, cultural, heritage, historic, historical, landmark(s), concert(s), exhibit(s),
      exhibition(s), gallery, galleries, performances, storytelling, literary, photography,
      craft(s), quilt(s), quilter(s), arts and crafts, local history, preserve history,
      preserving history, preservation of history, the history of, band, festival(s), new plays,
      stage plays, artistic, ensemble(s), native american(s), indigenous, tribal, tribe(s), chumash,
      ceremon(y), ceremon(ies)
    `),
    weak: list(`
      culture, history, performance, performing, perform, performer(s), creative, creativity, stage,
      actor(s), productions, audience(s), entertainment, plays
    `),
  },
  education: {
    strong: list(`
      elementary school(s), middle school(s), junior high, junior high school(s), high school(s),
      senior high school(s), senior high, charter school(s), private school(s), public school(s),
      christian school(s), preschool(s), pre school(s), pre k, kindergarten, montessori,
      community college(s), school district(s), scholarship(s), tutor(s), tutoring, literacy, pta,
      ptsa, pto, ptso, pfa, pfo, parent teacher, parents and teachers, parents teachers,
      parent faculty, congress of parents, home and school, library, libraries,
      education foundation(s), educational foundation(s), curriculum, curricula, classroom(s),
      tuition, k 12, k12, grades k, homeschool, homeschooling, virtual academy, classical academy,
      classical christian, christian education, christian higher education, bible college(s),
      college preparatory, college prep, stem education, education of children, education of youth,
      education of students, band booster(s), music booster(s), choir booster(s), booster club(s),
      booster(s), early childhood, college scholarship(s), college tuition, financial literacy,
      higher education, liberal arts, language arts, high school senior(s), graduating senior(s),
      college senior(s)
    `),
    medium: list(`
      school(s), college(s), student(s), teacher(s), educator(s), academic(s), preparatory, math,
      university, universities, science education, science program(s), education program(s),
      educational program(s), educational support, public education, school age, child development,
      after school, afterschool, stem, educational center(s), grades, grade school(s),
      school supplies, trade school(s)
    `),
    weak: list(`
      education, educational, educate, educates, educating, training, trainings, course(s),
      awareness, teaching, teach, classes, instruction, instructional, workshop(s), lecture(s),
      seminar(s), learning, symposium, symposia, academy, academies, science, sciences, alumni
    `),
  },
  youth: {
    strong: list(`
      youth development, youth program(s), at risk youth, foster youth, foster care,
      foster child(ren), boy scout(s), girl scout(s), cub scout(s), scouts of america, scouting,
      scout troop(s), boys and girls club(s), boys and girls, big brothers, big sisters, 4 h, 4h,
      ffa, future farmers, little league, pony league, pony baseball, pop warner, ayso,
      police activities league, police athletic league, youth soccer, youth baseball,
      youth football, youth basketball, youth sports, youth softball, youth camp(s),
      youth center(s), teen center(s), ymca, ywca, soccer, baseball, softball, basketball, football,
      lacrosse, volleyball, wrestling, gymnastics, cheerleading, water polo, swim team(s),
      swim club(s), aquatics, track club(s), track and field, martial arts, karate, taekwondo, judo,
      sports league(s), after school program(s), afterschool program(s), neglected child(ren),
      abused child(ren), child abuse, child welfare, court appointed special
    `),
    medium: list(`
      youth, youths, teen(s), teenager(s), adolescent(s), young people, young adult(s), mentor(s),
      mentoring, mentorship, sports, sport, athletic(s), athlete(s), cheer, coach(es), coaching,
      playground(s), summer camp(s), orphan(s), orphaned, orphanage(s), foster parent(s),
      foster famil(y), foster famil(ies), equestrian, explorer post, police explorers, after school,
      afterschool, tennis, day care, daycare, child care, childcare, teenage, young women,
      young men, sportsmanship, umpire(s), swimming, boxing, jiu jitsu, rugby, hockey, cricket,
      rowing, surfing, skateboarding, cycling
    `),
    weak: list(`
      children, childrens, child, kids, kid, childhood, camp(s), league, team(s), recreation,
      recreational, player(s), game(s)
    `),
  },
  economic_opportunity: {
    strong: list(`
      job training, job skills, job readiness, job placement, workforce development,
      workforce training, employment services, employment training, career development,
      career training, career readiness, apprenticeship(s), apprentice(s), journeyman, journeymen,
      economic development, chamber of commerce, chambers of commerce, small business(es),
      entrepreneur(s), entrepreneurship, startup(s), business incubator(s), microenterprise,
      vocational training, labor management, business association(s), merchant(s) association,
      business improvement, tourism, visitors bureau, economic opportunity, community development,
      trade association(s), farm bureau, building trades, resume writing, labor union(s),
      trade union(s), women founders, agricultural industry, financial literacy, culinary arts,
      culinary training
    `),
    medium: list(`
      job(s), employment, workforce, career(s), business(es), economic, lending, organized labor,
      economy, commerce, vocational, self sufficiency, financial stability, downtown, farmworker(s),
      farm worker(s), fieldworker(s), farm labor, farm laborer(s), entrepreneurial, founders,
      realtor(s), real estate
    `),
    weak: list(`
      professional(s), workers, worker, industry, industries, labor, commercial, trade
    `),
  },
  basic_needs: {
    strong: list(`
      food bank(s), food pantry, food pantries, soup kitchen(s), food distribution, food drive(s),
      food insecurity, food insecure, food assistance, emergency food, hunger, hungry, homelessness,
      unhoused, emergency shelter(s), homeless shelter(s), transitional housing, supportive housing,
      affordable housing, low income housing, housing, rental assistance, rent assistance,
      utility assistance, eviction(s), domestic violence, human trafficking, trafficking,
      sexual assault, crisis hotline(s), crisis line(s), crisis intervention, disaster relief,
      emergency assistance, emergency relief, fire relief, fire victim(s), wildfire relief,
      wildfire victim(s), wildfire survivor(s), habitat for humanity, salvation army,
      rescue mission(s), vincent de paul, basic needs, clothing closet(s), poverty, meals on wheels,
      humanitarian aid, humanitarian relief, care package(s)
    `),
    medium: list(`
      groceries, grocery, clothing, clothes, emergency, crisis, disaster(s), relief, hardship(s),
      home repair(s), roof repair(s), roofs, families in need, people in need, individuals in need,
      children in need, less fortunate, needy, low income families, low income individuals,
      low income households, social services, human services, supportive services, case management,
      family services, humanitarian, fire survivors, thomas fire(s), woolsey fire, hill fire,
      the poor, poor families, impoverished, war victims, victims of war, diapers
    `),
    weak: list(`
      assistance, those in need, in need, underprivileged, underserved, vulnerable, low income,
      disadvantaged, backpack(s)
    `),
  },
  health: {
    strong: list(`
      hospital(s), clinic(s), hospice, palliative, medical center(s), mental health,
      behavioral health, public health, community health, health services, health education,
      medical staff, cancer, oncology, alzheimers, dementia, parkinsons, autism, diabetes,
      multiple sclerosis, cerebral palsy, epilepsy, heart disease, heart screening(s), cardiac,
      stroke, disease(s), illness(es), mental illness, substance abuse, substance use,
      drug and alcohol, alcohol and drug, addiction(s), alcoholism, alcoholic(s),
      alcoholics anonymous, 12 step, overdose, naloxone, harm reduction, sober living, sobriety,
      sober, dental, dentist(s), dentistry, physician(s), nurse(s), patients, patient care,
      patient services, pediatric(s), pediatrician(s), suicide prevention, deaf, blind, blindness,
      visually impaired, hearing impaired, hearing loss, eyeglasses, pregnanc(y), pregnanc(ies),
      prenatal, maternal health, therapeutic riding, medical research, down syndrome,
      developmental disabilities, developmentally disabled, physical therapy, occupational therapy,
      speech therapy, hiv, hiv aids, aids foundation, aids epidemic, aids pandemic, healing arts,
      psychoanalytic, psychoanalysis, psychotherapy, sports injur(y), sports injur(ies),
      injury prevention, endocrine, metabolic
    `),
    medium: list(`
      health, medicine, wellness, therapeutic, therapist(s), counseling, counselor(s), disabilities,
      disability, disabled, special needs, grief, bereavement, peer support, support group(s),
      healing, yoga, psychological, clinical, medication(s), diagnosis, disorder(s), cure,
      inpatient, ultrasound(s)
    `),
    weak: list(`
      healthy, well being, wellbeing, fitness, nutrition, nutritional, care, chronic, patient
    `),
  },
  environment: {
    strong: list(`
      environmental education, environmental protection, environmental justice,
      environmental stewardship, environmental conservation, protect the environment,
      protecting the environment, natural environment, conservation, conservancy, watershed(s),
      wetland(s), open space(s), land trust(s), native plant(s), sustainable agriculture,
      sustainable farming, sustainable food, sustainable energy, clean energy, native habitat,
      native vegetation, stormwater, soil erosion, erosion control, tree planting, urban forest(s),
      reforestation, climate change, climate action, renewable energy, solar, recycling, compost,
      composting, pollution, clean water, clean air, regenerative agriculture, permaculture,
      organic farming, soil health, ocean health, forest health, watershed health, national park(s),
      state park(s), regional park(s), surfrider, sierra club, channelkeeper, audubon,
      botanical garden(s), arboretum, nature preserve(s), nature center(s), natural resource(s),
      biodiversity, water quality, groundwater, beach cleanup(s), river cleanup(s),
      coastal cleanup(s), ocean conservation, marine conservation, wildlife habitat,
      habitat restoration
    `),
    medium: list(`
      environmental, habitat(s), wildlife, ocean(s), marine, coastal, coastline, river(s), creek(s),
      forest(s), tree(s), trail(s), hiking, farm(s), farming, agriculture, agricultural, gardening,
      community garden(s), school garden(s), climate, ecology, parks and recreation, parks,
      water conservation, invasive species, invasive plant(s), steward(s), stewardship
    `),
    weak: list(`
      environment, environments, natural, outdoor(s), water, land, sustainable, sustainability,
      nature, garden(s), scenic, green
    `),
  },
  animals: {
    strong: list(`
      animal(s), animal shelter(s), animal rescue(s), animal welfare, animal adoption(s),
      humane society, humane societies, spay, spaying, neuter, neutering, veterinary,
      veterinarian(s), dog rescue(s), cat rescue(s), horse rescue(s), wildlife rescue(s),
      wildlife rehabilitation, dogs, cats, kitten(s), pupp(y), pupp(ies), feral, canine(s), equine,
      marine mammal(s), sea lion(s), shelter pets, shelter animals, shelter dogs, pet adoption(s),
      elephant(s), condor(s), homeless animal(s), homeless pet(s), homeless dog(s), homeless cat(s),
      stray animal(s), stray dog(s), stray cat(s), senior dog(s), senior cat(s), senior pet(s),
      racehorse(s), sporthorse(s), thoroughbred(s), alpaca(s), donkey(s), wolves, whale(s),
      dolphin(s), sea turtle(s), turtle(s), tortoise(s), raptor(s), wild horse(s), fox(es),
      rhino(s), rhinoceros, poaching, anti poaching, animal cruelty, cruelty to animals, no kill,
      overpopulation, companion animal(s)
    `),
    medium: list(`
      dog, cat, pet(s), horse(s), bird(s), wildlife, pet food, vaccination(s), breed(s), species
    `),
  },
  seniors: {
    strong: list(`
      seniors, senior citizen(s), senior center(s), senior living, senior housing, senior services,
      senior nutrition, elderly, elderly and disabled, older adult(s), older person(s),
      older american(s), agency on aging, assisted living, nursing home(s), elder care, eldercare,
      elder abuse, meals on wheels
    `),
    medium: list(`
      senior, aging, retiree(s), retirement home(s), retirement communit(y),
      retirement communit(ies), elder(s), dementia, alzheimers
    `),
  },
  community_civic: {
    strong: list(`
      church(es), iglesia(s), ministry, ministries, congregation(s), parish(es), diocese,
      synagogue(s), mosque(s), chabad, gospel, bible, biblical, worship, jesus, jesus christ,
      christ, seminary, monastery, monastic, rotary, rotary club(s), rotary international,
      lions club(s), kiwanis, soroptimist, optimist club(s), elks lodge(s), masonic, freemason(s),
      knights of columbus, exchange club(s), sertoma, zonta, womans club(s), womens club(s),
      junior league, national charity league, assistance league, service club(s),
      service organization(s), homeowners association(s), home owners association(s),
      property owners association(s), hoa, neighborhood association(s), community association(s),
      country club(s), social club(s), golf club(s), yacht club(s), civil rights, legal aid,
      legal services, voter registration, legal assistance, legal representation, legal advocacy,
      criminal justice, juvenile justice, restorative justice, community organizing,
      grassroots organizing, police, sheriff(s), sheriffs, law enforcement, firefighter(s),
      fire department(s), fire dept, peace officer(s), search and rescue, american legion, vfw,
      veterans of foreign wars, disabled american veterans, bar association(s), civic betterment,
      police service dog(s), police dog(s), k9 unit(s), k 9 unit(s), fire safe council(s),
      fire chief(s), firefighting, fire fighter(s), fire prevention, fire protection, fire safety,
      buddha, buddhism, social justice, moose lodge(s), loyal order of moose, elks, odd fellows
    `),
    medium: list(`
      christian(s), catholic(s), lutheran(s), methodist(s), baptist(s), presbyterian(s), episcopal,
      jewish, torah, islamic, muslim(s), buddhist(s), hindu(s), sikh(s), faith, faith based, god,
      meditation, evangelical, preach, preaches, preaching, lord, religious, pastor(s),
      discipleship, evangelism, missionary, missionaries, prayer, mission trip(s), veteran(s),
      neighborhood(s), public policy, advocacy, civic, temple(s), rabbi(s), marine corps,
      community service, service project(s), attorney(s), justice, immigrant(s), immigration,
      refugee(s), mediation, dispute resolution, conflict resolution, taxpayer(s), voter(s),
      political, public safety, emergency responders, first responders, homeowners,
      community center(s), community building, wildfire(s), advocate(s), latino(s), latina(s),
      grassroots, journalism, journalist(s), community festival(s), pilgrimage, disaster response,
      emergency preparedness, fraternal, fraternity, lodge(s)
    `),
    weak: list(`
      community, communities, social, society, club(s), public benefit, charitable, spiritual,
      citizen(s), teachings, government, legal
    `),
  },
};

/**
 * Words whose meaning depends on the rest of the text. Each tries its `when` causes in order and
 * takes the first with solid evidence elsewhere, or with `leads`, the first that has the most of
 * any cause. Failing that it takes `otherwise`, or says nothing.
 */
export interface ContextWord {
  phrases: readonly string[];
  when: readonly { cause: CauseKey; tier: LexiconTier; leads?: boolean }[];
  otherwise?: { cause: CauseKey; tier: LexiconTier };
}

export const CONTEXT_WORDS: readonly ContextWord[] = [
  { phrases: list('rescue(s), rescued, rescuing'), when: [{ cause: 'animals', tier: 'strong' }] },
  {
    phrases: list('shelter(s), sheltered, sheltering'),
    when: [{ cause: 'animals', tier: 'weak', leads: true }],
    otherwise: { cause: 'basic_needs', tier: 'medium' },
  },
  {
    phrases: list('food, foods, meal(s), feeding'),
    when: [{ cause: 'animals', tier: 'weak', leads: true }],
    otherwise: { cause: 'basic_needs', tier: 'medium' },
  },
  {
    phrases: list('homeless'),
    when: [{ cause: 'animals', tier: 'weak', leads: true }],
    otherwise: { cause: 'basic_needs', tier: 'strong' },
  },
  {
    phrases: list('health care, healthcare, medical care, medical services'),
    when: [{ cause: 'animals', tier: 'weak', leads: true }],
    otherwise: { cause: 'health', tier: 'strong' },
  },
  {
    phrases: list('medical, treatment, rehabilitation, therapy, therapies'),
    when: [{ cause: 'animals', tier: 'weak', leads: true }],
    otherwise: { cause: 'health', tier: 'medium' },
  },
  {
    phrases: list('k9, k 9'),
    when: [{ cause: 'community_civic', tier: 'medium' }],
    otherwise: { cause: 'animals', tier: 'medium' },
  },
  {
    phrases: list('adoption(s), adopt, adopted, adopting, foster home(s)'),
    when: [
      { cause: 'animals', tier: 'medium' },
      { cause: 'youth', tier: 'medium' },
    ],
  },
];

/**
 * Names that settle the strongest cause outright, whatever the programs add up to. A Rotary club
 * funds scholarships and a church runs a pantry, and they are still a service club and a church.
 */
export const DEFINING_NAMES: Readonly<Partial<Record<CauseKey, readonly string[]>>> = {
  community_civic: list(`
    church(es), iglesia(s), parish(es), diocese, synagogue(s), mosque(s), chabad, rotary, kiwanis,
    lions club(s), soroptimist, optimist club(s), elks lodge(s), moose lodge(s),
    loyal order of moose, masonic, knights of columbus, exchange club(s), sertoma, zonta,
    womans club(s), womens club(s), homeowners association(s), home owners association(s),
    property owners association(s), hoa, neighborhood association(s)
  `),
};

/** Phrases that eat their words in every group, so a shorter phrase inside them cannot fire. */
export const BLOCKED_PHRASES: readonly string[] = list(`
  senior staff, senior management, senior leader(s), senior leadership, senior pastor(s),
  senior vice president(s), senior officer(s), senior executive(s), senior manager(s),
  senior director(s), senior advisor(s), senior fellow(s), senior class(es), senior project(s),
  senior night, family foundation(s), family fund(s), family trust(s), family charitable,
  food for thought, state of the art, work(s) of art, the art of, art of, hot dog(s), top dog,
  cat scan(s), band of, long history of, rich history of, medical history, good faith, aging out,
  aging infrastructure, church elder(s), christmas tree(s), tree lighting, family tree,
  tennis clinic(s), sports clinic(s), skills clinic(s), coaching clinic(s), soccer clinic(s),
  basketball clinic(s), baseball clinic(s), football clinic(s), softball clinic(s), cheer clinic(s),
  legal clinic(s)
`);

/** Blocked only in the cause scan: the words still say who is served or how soon. */
export const CAUSE_BLOCKED_PHRASES: readonly string[] = list(`
  educational purposes, charitable and educational, educational and charitable,
  charitable educational, scientific and educational, educational and scientific,
  educational scientific, religious charitable, economic status, socioeconomic status,
  social status, economic background(s), financial health, economic health, fiscal health,
  organizational health, health and safety, health and welfare, health insurance, health benefit(s),
  culture of, academic performance, athletic performance, student performance, high performance,
  job performance, financial performance
`);

export const BENEFICIARY_LEXICON: Readonly<Record<BeneficiaryKey, TieredPhrases>> = {
  'beneficiary.children': {
    strong: list(`
      children, childrens, child, kids, kid, youth, youths, teen(s), teenager(s), adolescent(s),
      infant(s), toddler(s), babies, preschooler(s), boys and girls, young people, school age,
      foster youth, foster child(ren), minors, grades k, k 12, k12, elementary school(s),
      middle school(s), high school(s), senior high school(s), junior high, high school senior(s),
      graduating senior(s), pta, ptsa, pto, ptso, pfa, pfo, little league, boy scout(s),
      girl scout(s), cub scout(s), preschool(s), kindergarten, montessori, band parents,
      booster parents, parents club(s), parent club(s), parents association(s),
      parent association(s), parent teacher, parents teachers, parents and teachers, parent faculty,
      congress of parents
    `),
    medium: list(`
      student(s), school(s), juvenile(s), girls, boys, young women, young men, young adult(s),
      softball, baseball, soccer, basketball, football
    `),
  },
  'beneficiary.adults_families': {
    strong: list(`
      families, parents, adults, women, womens, men, mothers, fathers, moms, dads, veteran(s),
      caregiver(s), individuals and families, households, low income families, working families,
      workers, survivors, homeless individuals, homeless men, homeless women,
      persons with disabilities, people with disabilities, disabled adults, disabled persons,
      apprentice(s), journeyman, journeymen, entrepreneur(s), small business owners, patients
    `),
    medium: list(`
      family, adult, employees
    `),
    weak: list(`
      individuals, persons, clients
    `),
  },
  'beneficiary.seniors': {
    strong: list(`
      seniors, senior citizen(s), senior center(s), senior living, senior housing, senior services,
      senior nutrition, elderly, older adult(s), older person(s), older american(s),
      agency on aging, retirees, nursing home(s), assisted living, elder care, eldercare,
      meals on wheels
    `),
    medium: list(`
      senior, aging, elder(s)
    `),
  },
  'beneficiary.community': {
    strong: list(`
      general public, public at large, entire community, whole community, community at large,
      all residents, county residents, community members, members of the public, all ages,
      neighborhoods, homeowners, property owners
    `),
    medium: list(`
      residents, the public, local community, our community, citizens, neighbors, neighborhood,
      congregation, parishioners, visitors, audiences
    `),
    weak: list(`
      community, communities, public
    `),
  },
};

export const HORIZON_LEXICON: Readonly<Record<HorizonKey, TieredPhrases>> = {
  'horizon.relief': {
    strong: list(`
      emergency, emergencies, crisis, crises, disaster(s), disaster relief, relief, food bank(s),
      food pantry, food pantries, soup kitchen(s), hunger, hungry, homeless, homelessness,
      emergency shelter(s), hospice, immediate needs, immediate relief, immediate assistance,
      urgent needs, survivors, victims, food assistance, rental assistance, financial assistance,
      wildfire(s), hardship(s), rescue(s), rescued, adoption(s), domestic violence
    `),
    medium: list(`
      food, meal(s), shelter(s), clothing, assistance, medical care, treatment, counseling,
      those in need, in need, basic needs, support group(s), patient(s), clinic(s), housing,
      poverty, health care, healthcare
    `),
  },
  'horizon.build': {
    strong: list(`
      scholarship(s), research, preservation, conservation, mentoring, mentorship,
      workforce development, economic development, job training, career development,
      capacity building, public policy, endowment, stewardship, long term, curriculum, literacy,
      museum(s), apprenticeship(s), future generations, next generation, lifelong
    `),
    medium: list(`
      education, educational, training, learning, skills, school(s), student(s), teach, teaching,
      classes, college(s), arts, music, performances, sports, character, self sufficiency,
      self esteem, confidence, awareness, advocacy, sustainable, sustainability, youth development,
      enrichment, youth, leadership, prevention, restoration, athletic(s), athlete(s), sport,
      baseball, softball, soccer, basketball, football, league(s), team(s), mentor(s), teen(s)
    `),
  },
};

export const GIVING_LEXICON: Readonly<Record<'giving.time' | 'giving.events', TieredPhrases>> = {
  'giving.time': {
    strong: list(`
      volunteer(s), volunteering, volunteerism, all volunteer, volunteer run, volunteer led,
      volunteer driven, volunteer based, volunteer opportunities, docent(s), volunteer support
    `),
    medium: list(`
      mentors
    `),
  },
  'giving.events': {
    strong: list(`
      gala(s), fundraiser(s), fundraising event(s), golf tournament(s), auction(s),
      annual dinner(s), luncheon(s), festival(s), concert(s), performances, parade(s), walkathon(s),
      5k, fun run(s), banquet(s), benefit concert(s), community event(s), special event(s),
      exhibition(s), art show(s), annual event(s), county fair(s), street fair(s), book fair(s),
      craft fair(s), health fair(s), resource fair(s), tournament(s), car show(s), horse show(s)
    `),
    medium: list(`
      events, exhibit(s), celebration(s)
    `),
  },
};
