// resume-data.ts: one source for every fact in the resume.
// The dark viewer (/resume), the print page (/resume-print) and the PDF
// (/resume.pdf) all read this file, so the text cannot drift.

export type ResumeItem = { label: string; value: string };

export type ResumeJob = {
  title: string;
  when: string;
  where: string;
  bullets: string[];
};

export const resume = {
  name: "Jorden Grose",
  roleLine: "Production, Automation & Logistics Specialist",
  email: "jgrose434@gmail.com",
  contact: [
    "Brantford, Ontario, Canada",
    "jgrose434@gmail.com",
    "Full-time, all shifts, available now",
    "No visa or sponsorship needed",
  ],
  summary:
    "12+ years of hands-on work in automotive production and robotics, warehouse and logistics, food-grade sanitation, and construction. Doubled the N1 line from 86 to 172 parts per hour in 30 days, and helped commission the N2 robotic line. Trained in-house on Raymond reach trucks and very narrow aisle. Promoted at every job, trained new operators and covered supervisor duties. Ready now for full-time work, all shifts and weekends.",

  jobs: [
    {
      title: "Warehouse and Logistics Associate",
      when: "2018 – 2022",
      where: "DHL Supply Chain, Brantford, Ontario",
      bullets: [
        "Promoted within the first month from case picking to layer picking, replenishment, receiving and shipping.",
        "Trained in-house and operated Raymond reach trucks, Pacer units and double pallet jacks in very narrow aisle racking.",
        "Kept pick accuracy and dock-to-stock flow steady on high-volume distribution shifts.",
      ],
    },
    {
      title: "Overnight Kitchen and Sanitation Lead",
      when: "2017 – 2018",
      where: "McDonald's, Stanley Street, Brantford, Ontario",
      bullets: [
        "Covered three months of relief on short-staffed overnight shifts: back-of-house assembly, stock prep and breakfast changeover.",
        "Ran deep overnight cleaning of grills, exhaust hoods, fans and prep stations to food-safety standard.",
        "Kept stations laid out and stocked so orders stayed quick and correct through the night.",
      ],
    },
    {
      title: "Production, Maintenance and Lead Operator",
      when: "2010 – 2017",
      where: "Hematite Manufacturing · Pavaco Plastics, Brantford, Ontario",
      bullets: [
        "Doubled N1 afternoon output from 86 to 172 parts per hour in 30 days by fixing sheet lathe feed, oven timing and chill press reliability.",
        "Worked with the engineers to design and launch the N2 sister line and its robotic trimming cells.",
        "Owned maintenance, high-pressure waterjet upkeep (coil and diamond-tip changes), ultrasonic welding and chill press tooling.",
        "Ran the B1 and V2 carousel vacuum forming lines with heavy plastic sheet tray changes.",
        "Trained every new operator, managed shipping and receiving, and covered shift supervisor duties.",
      ],
    },
    {
      title: "Construction and Renovation Labourer",
      when: "2006 – 2010",
      where: "Residential and commercial construction, Hamilton and Brantford, Ontario",
      bullets: [
        "Trained from age 14 in demolition, framing, roofing, metal fabrication, welding, drywall, siding, flooring and basic plumbing.",
        "Used hand and power tools through every stage of residential and commercial work.",
      ],
    },
  ] satisfies ResumeJob[],

  skills: [
    "Production, assembly and automation",
    "Robotic trimming cells and machine setup",
    "Chill presses, sheet lathes, forming ovens",
    "Carousel vacuum forming, B1 and V2 lines",
    "Preventative maintenance and tooling changeovers",
    "High-pressure waterjet, ultrasonic welding, metal work",
    "Raymond reach truck, Pacer, double pallet jack",
    "Very narrow aisle, layer picking, shipping and receiving",
    "Food-grade sanitation",
    "Framing, roofing, drywall, siding",
    "Training new operators",
    "Computer and tech work",
  ],

  training: [
    { label: "Raymond reach truck", value: "trained in-house at DHL" },
    { label: "Narrow aisle and layer picking", value: "trained in-house at DHL" },
    { label: "Pacer and double pallet jack", value: "trained in-house at DHL" },
    { label: "Food-grade sanitation", value: "overnight lead at McDonald's, 2017 to 2018" },
  ] satisfies ResumeItem[],

  details: [
    { label: "Availability", value: "now, full-time, all shifts and weekends" },
    { label: "Pay", value: "minimum wage or higher, CAD" },
    { label: "Transport", value: "Brantford Transit / reliable local commute" },
    { label: "Since 2022", value: "family care at home, now complete" },
    { label: "Education", value: "Ontario Secondary School Diploma (OSSD) or GED" },
    { label: "Work permit", value: "can work in Canada, no visa" },
  ] satisfies ResumeItem[],

  note: "More detail, and an AI receptionist named Sonia, at the personal site. Ask for the link in email.",
};
