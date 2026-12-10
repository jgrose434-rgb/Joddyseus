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
  roleLine: "Production Operator · Warehouse and Logistics · General Labour · Computer Work",
  email: "jgrose434@gmail.com",
  contact: [
    "Brantford, Ontario, Canada",
    "jgrose434@gmail.com",
    "Full-time, all shifts, available now",
    "No visa or sponsorship needed",
  ],
  summary:
    "Sixteen years of hands-on work in production and robotics, warehouse and logistics, and residential construction. Trained in-house on Raymond reach trucks, robotic cells and high-pressure waterjet equipment. Promoted at every job, including training new operators and covering supervisor duties. Now ready for full-time work, all shifts.",

  jobs: [
    {
      title: "Warehouse and Logistics Associate",
      when: "2018 – 2022",
      where: "DHL Supply Chain, Ontario",
      bullets: [
        "Advanced from case picking to replenishment, then receiving, each step in about a month.",
        "Trained in-house on Raymond reach trucks, Pacer equipment and double pallet jacks.",
        "Worked narrow aisle, layer picking, shipping and receiving.",
      ],
    },
    {
      title: "Production and Robotics Operator",
      when: "2010 – 2017",
      where: "Hematite Manufacturing · Pavaco Products, Ontario",
      bullets: [
        "Ran robotic production cells and vacuum forming lines making automotive parts.",
        "Performed robotic tooling changeovers and set the robot and machine for each new tool.",
        "Maintained high-pressure waterjet cutters, including coil changes and diamond-tip replacement.",
        "Operated ultrasonic welding and assembled chill press tooling.",
        "Helped the team increase output by 86 parts per hour across two production lines.",
        "Promoted into material handling, shipping and receiving, and training new operators; covered supervisor duties when needed.",
      ],
    },
    {
      title: "Construction Labourer",
      when: "2006 – 2010",
      where: "Residential construction and renovations, Ontario",
      bullets: [
        "Built and renovated homes: framing, roofing, drywall, siding, flooring and basic plumbing.",
        "Used hand and power tools through every stage of residential construction.",
      ],
    },
  ] satisfies ResumeJob[],

  skills: [
    "Production and assembly",
    "Robotic cells and machine operation",
    "Reach truck, narrow aisle, layer picking",
    "Shipping, receiving, material handling",
    "High-pressure waterjet, ultrasonic welding",
    "Framing, roofing, drywall, siding",
    "Hand and power tools",
    "Training new operators",
    "Computer and tech work",
  ],

  training: [
    { label: "Raymond reach truck", value: "trained in-house at DHL" },
    { label: "Narrow aisle and layer picking", value: "trained in-house at DHL" },
    { label: "Pacer and double pallet jack", value: "trained in-house at DHL" },
  ] satisfies ResumeItem[],

  details: [
    { label: "Availability", value: "now, full-time, all shifts" },
    { label: "Pay", value: "minimum wage or higher, CAD" },
    { label: "Transport", value: "Brantford Transit / reliable local commute" },
    { label: "Since 2022", value: "family care at home, now complete" },
    { label: "Education", value: "high school diploma or GED" },
    { label: "Work permit", value: "can work in Canada, no visa" },
  ] satisfies ResumeItem[],

  note: "More detail, and an AI receptionist named Sonia, at the personal site. Ask for the link in email.",
};
