/** The language in one page, for people and for Claude (the MCP server returns it from `syntax_reference`). */
export const SYNTAX = `Edgewise diagram code. One statement per line. // starts a comment.

title Cloud architecture        optional heading above the diagram
direction right                 right (default) or down

Server                          a node
Server [icon: server]           a node with properties
Server [shape: diamond]         shapes: rect (default), rounded, ellipse, diamond, triangle, parallelogram, cylinder
Server [label: "Web server"]    show different text than the name used in edges
"Name, with: odd > chars"       quote names that contain commas, colons or operators

VPC [color: violet] {           a group; nest as deep as needed
  API [icon: server]
  Worker [icon: box]
}

A > B                           edge with an arrow
A < B                           arrow pointing back at A
A <> B                          arrow at both ends
A - B                           line with no arrow (spaces around the - are required)
A > B, C                        one source, several targets
A, B > C                        several sources, one target
A > B > C                       a chain
A > B: request                  label on the edge
A > B: slow [style: dashed, color: coral]   edge properties after the label
VPC > Database                  a group can be either end of an edge

Node properties:  icon, shape, label
Group properties: color, label
Edge properties:  color, style (solid, dashed, dotted), route (elbow, straight)
Icons:  server, box, db, user, card, lock
        also Eraser names: aws-ec2, aws-lambda, aws-rds, aws-s3, aws-sqs, aws-iam and similar map onto these six
Colors: cyan, violet, green, amber, coral (blue, purple, orange, yellow and red are accepted), or a hex value like #5b4bdb
        group colors tint the group; edge colors also accept ink and line

Names are unique across the whole diagram. A name used in an edge before it is declared creates a node
in the group being written. Layout is automatic: edges run left to right (or top to bottom).`;
