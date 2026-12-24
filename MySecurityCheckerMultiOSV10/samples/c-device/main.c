/* The settings menu of a small device, written the way it should not be. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void rename_device(const char *given)
{
    char name[16];
    strcpy(name, given);
    printf(name);
}

static void ping(const char *host)
{
    char command[64];
    sprintf(command, "ping %s", host);
    system(command);
}

int main(void)
{
    char line[32];
    gets(line);
    rename_device(line);
    scanf("%s", line);
    ping(line);
    return 0;
}
